import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createQualityCheck, initialGuide } from './captureQuality'
import type { CaptureDiagnostics } from './captureQuality'
import {
  analyzeFrame, captureFrame, changesPose, compareSegments, createResult, guideFrame,
  initialSeamAdjustment, makeSamplers, maxManualOverlap, maxSegments, measurePaperWidth, minManualOverlap,
  neutralPose, overlapPreview, printCut, rebaseSeamAdjustment, segmentSourceWidth,
} from './images'
import type { SeamAdjustment, Shot } from './images'
import { ImagePreview } from './ImagePreview'
import { prepareLongSegment } from './longSegment'
import { usePrintAlignment } from './usePrintAlignment'
import { QualityDiagnostics, recentReadingLimit } from './QualityDiagnostics'
import { hasImageInReceiptCrop, initialReceiptEdit, ReceiptEditor, renderReceiptEdit, scaleReceiptEdit } from './ReceiptEditor'
import type { ReceiptEdit } from './ReceiptEditor'
import { SeamRecovery } from './SeamRecovery'
import { useShortReceipt } from './ShortReceipt'
import { useStraightening } from './useStraightening'
import { useCamera } from './useCamera'
import './prototype.css'

type SavedSeam = { adjustment: SeamAdjustment; precedingPose: typeof neutralPose }
type SeamHistory = Partial<Record<number, (SavedSeam | null)[]>>
type ResolvedSeam = { adjustment: SeamAdjustment; needsReview: boolean; alignmentChanged: boolean }

export type FinishedCapture = {
  guideWidth: number
  originals: HTMLCanvasElement[]
  image: HTMLCanvasElement
  finish: ReceiptEdit | null
  seams: SeamAdjustment[]
  displayPages?: () => Iterable<HTMLCanvasElement>
}

export function Prototype({ onSave }: { onSave?: (capture: FinishedCapture) => Promise<string> } = {}) {
  const [shooting, setShooting] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [shots, setShots] = useState<Shot[]>([])
  const [pending, setPending] = useState<Shot | null>(null)
  const [replacement, setReplacement] = useState<number | null>(null)
  const [manual, setManual] = useState<SeamHistory>({})
  const [selectedSeam, setSelectedSeam] = useState<number | null>()
  const [reviewingReceipt, setReviewingReceipt] = useState(false)
  const [receiptComplete, setReceiptComplete] = useState(false)
  const [frameWidth, setFrameWidth] = useState(0.72)
  const [overlayFraction, setOverlayFraction] = useState(0.25)
  const [actualSize, setActualSize] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [originalEdit, setFinishEdit] = useState<ReceiptEdit | null>(null)
  const [captureError, setCaptureError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const leaveCommitted = useRef(false)
  const [copied, setCopied] = useState(false)
  const [guide, setGuide] = useState(initialGuide)
  const [readingHistory, setReadingHistory] = useState<CaptureDiagnostics[]>([])
  const [stale, setStale] = useState(false)
  const [livePaperWidth, setLivePaperWidth] = useState<number>()
  const showDiagnostics = new URLSearchParams(window.location.search).get('diagnostics') === '1'
  const quality = useRef<{ check: ReturnType<typeof createQualityCheck>; samplers: ReturnType<typeof makeSamplers> } | null>(null)
  const camera = useCamera(shooting, attempt)
  const { video } = camera
  const frame = useMemo(() => guideFrame(frameWidth), [frameWidth])
  const captureMode = shots.length === 0 || (shots.length === 1 && replacement === 0) ? 'auto' : 'long'
  const segments = useMemo(() => shots.map(prepareLongSegment), [shots])
  const stitchShots = useMemo(() => segments.map(({ shot }) => shot), [segments])
  const previous = stitchShots[(replacement ?? shots.length) - 1]
  const overlay = useMemo(() => previous && overlapPreview(previous), [previous])
  const overlayWidth = previous && overlay && 100 * overlay.sourceWidth * (
    livePaperWidth && previous.paperWidth ? livePaperWidth / frame.width / previous.paperWidth
      : 1 / (previous.guideWidth ?? previous.image.width * frame.width)
  )
  const seams = useMemo(() => stitchShots.slice(1).map((shot, index) => compareSegments(stitchShots[index], shot)), [stitchShots])
  const print = usePrintAlignment(stitchShots)
  const matching = print.some(entry => !entry)
  const resolvedSeams = useMemo(() => seams.reduce<ResolvedSeam[]>((resolved, seam, index) => {
    const previous = stitchShots[index], current = stitchShots[index + 1]
    const precedingPose = resolved.at(-1)?.adjustment ?? neutralPose
    const saved = manual[index]?.at(-1)
    const feature = print[index]?.adjustment
    const initial = saved?.adjustment ?? feature ?? initialSeamAdjustment(previous, current,
      seam.score >= 0.6 ? seam.fraction : overlayFraction)
    const adjusted = rebaseSeamAdjustment(previous, current, initial, saved?.precedingPose ?? neutralPose, precedingPose)
    const fraction = Math.max(minManualOverlap, Math.min(maxManualOverlap, adjusted.fraction))
    const alignmentChanged = Math.abs(fraction - adjusted.fraction) > 0.000001
    const unsafe = Math.abs(adjusted.rotation) > Math.PI / 15 || Math.abs(adjusted.x) > 0.4
      || adjusted.scale < 0.5 || adjusted.scale > 2
    const needsReview = alignmentChanged || (!saved && (unsafe || print[index]?.conflict || (!feature &&
      (!seam.confident || Boolean(previous.reviewSeam || current.reviewSeam)))
      || (changesPose(precedingPose) && (Boolean(manual[index - 1]?.at(-1)) || resolved[index - 1]?.needsReview))))
    const cut = !saved && !needsReview && !matching
      ? feature || changesPose(precedingPose) ? printCut(previous, current, precedingPose, adjusted) : seam.cut
      : undefined
    resolved.push({ adjustment: { ...adjusted, fraction, cut }, needsReview, alignmentChanged })
    return resolved
  }, []), [stitchShots, seams, manual, overlayFraction, print, matching])
  const unresolvedIndex = resolvedSeams.findIndex((seam) => seam.needsReview)
  const unresolved = unresolvedIndex >= 0
  const seamIndex = selectedSeam === undefined ? unresolvedIndex : selectedSeam ?? -1
  const short = shots.length === 1
  const result = useMemo(() => {
    if (shots.length < 2 || shooting || pending || matching || (unresolved && !reviewingReceipt)) return {}
    try {
      return { image: createResult(stitchShots, resolvedSeams.map((seam) => seam.adjustment)) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : '合成を続けられませんでした。' }
    }
  }, [stitchShots, shots.length, shooting, pending, unresolved, resolvedSeams, reviewingReceipt, matching])
  const shortResult = useShortReceipt(short ? shots[0] : undefined)
  const straight = useStraightening(result.image)
  const finishSource = shortResult?.canvas ?? straight.source?.canvas
  const finishEdit = straight.enabled ? straight.edit : originalEdit
  const initialFinish = useMemo(() => finishSource && initialReceiptEdit(finishSource, shortResult?.rect), [finishSource, shortResult])
  const appliedFinish = useMemo(() => finishSource && finishEdit
    ? scaleReceiptEdit(finishEdit, finishSource.width, finishSource.height) : null, [finishSource, finishEdit])
  const finished = useMemo(() => finishSource && initialFinish && !finishing
    ? renderReceiptEdit(finishSource, appliedFinish ?? initialFinish) : undefined, [finishSource, initialFinish, appliedFinish, finishing])
  const canFinish = !appliedFinish || Boolean(finishSource && hasImageInReceiptCrop(finishSource, appliedFinish))
  const hasUnsavedCapture = Boolean(pending) || shots.length > 0

  useEffect(() => {
    if (!onSave || !hasUnsavedCapture) return
    function preventLoss(event: BeforeUnloadEvent) {
      if (!leaveCommitted.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', preventLoss)
    return () => window.removeEventListener('beforeunload', preventLoss)
  }, [onSave, hasUnsavedCapture])

  useEffect(() => {
    if (!shooting || !camera.width) return
    const element = video.current
    if (!element) return
    const session = { check: createQualityCheck(showDiagnostics), samplers: makeSamplers() }
    quality.current = session
    let lastVideoTime = -1
    let lastSampleAt = -Infinity
    let missingPaperWidths = 0
    const timer = window.setInterval(() => {
      const at = performance.now()
      if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || element.currentTime === lastVideoTime) {
        if (at - lastSampleAt > 350) {
          setGuide(initialGuide)
          if (showDiagnostics) setStale(true)
        }
        return
      }
      lastVideoTime = element.currentTime
      lastSampleAt = at
      const { guide: next, diagnostics, inspected } = session.check.check(element, frame, captureMode, session.samplers, at)
      if (previous) {
        const width = measurePaperWidth(inspected.sample, session.samplers.edges)
        if (width === undefined) {
          if (++missingPaperWidths >= 4) setLivePaperWidth(undefined)
        } else {
          missingPaperWidths = 0
          setLivePaperWidth((value) => {
            if (value === undefined) return width
            return Math.abs(value - width) > 0.015 ? value * 0.65 + width * 0.35 : value
          })
        }
      }
      if (diagnostics) {
        setStale(false)
        setReadingHistory((samples) => [...samples.slice(1 - recentReadingLimit), diagnostics])
      }
      setGuide((current) => current.label === next.label && current.status === next.status ? current : next)
    }, 120)
    return () => { window.clearInterval(timer); quality.current = null }
  }, [shooting, attempt, captureMode, camera.width, camera.height, video, frame, showDiagnostics, previous])

  function openCamera(target: number | null = null) {
    setSelectedSeam(undefined)
    setReviewingReceipt(false)
    setReceiptComplete(false)
    setReplacement(target)
    setCaptureError('')
    quality.current = null
    setGuide(initialGuide)
    setReadingHistory([])
    setStale(false)
    setLivePaperWidth(undefined)
    setAttempt((value) => value + 1)
    setShooting(true)
  }

  function capture() {
    const element = video.current
    const session = quality.current
    const at = performance.now()
    if (!element || !session?.check.canRelease(at) || element.paused
      || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !element.videoWidth) return
    try {
      const checked = session.check.check(element, frame, captureMode, session.samplers, at)
      setGuide(checked.guide)
      const { diagnostics } = checked
      if (diagnostics) setReadingHistory((samples) => [...samples.slice(1 - recentReadingLimit), diagnostics])
      if (!checked.guide.canCapture) return
      const crop = checked.useFullFrame ? { left: 0, top: 0, width: 1, height: 1, rotation: 0 } : checked.inspected.crop
      const { profile, detail } = checked.useFullFrame ? analyzeFrame(checked.inspected.sample, crop, session.samplers.profile,
        { width: element.videoWidth, height: element.videoHeight }) : checked.inspected
      setPending(captureFrame(element, crop, profile, detail, {
        diagnostics: showDiagnostics, liveOutline: checked.outline ?? undefined, guideWidth: frame.width,
        reviewSeam: checked.reviewSeam, useFullFrame: checked.useFullFrame,
      }))
      setShooting(false)
    } catch {
      setCaptureError('画像を取得できませんでした。映像を確認してもう一度撮影してください。')
    }
  }

  function accept(continueShooting: boolean) {
    if (!pending) return
    if (replacement === null) {
      setShots([...shots, pending])
    } else {
      setShots(shots.map((shot, index) => index === replacement ? pending : shot))
      setManual((previous) => {
        const retained = { ...previous }
        delete retained[replacement - 1]
        delete retained[replacement]
        return retained
      })
    }
    if (replacement === null || short) setFinishEdit(null)
    setPending(null)
    setReplacement(null)
    setCopied(false)
    if (continueShooting) openCamera()
  }

  function keepSeam(index: number, adjustment: SeamAdjustment | null) {
    const precedingPose = resolvedSeams[index - 1]?.adjustment ?? neutralPose
    setSelectedSeam(index)
    setManual((previous) => ({
      ...previous, [index]: [...(previous[index] ?? []), adjustment ? { adjustment, precedingPose } : null],
    }))
  }

  function undoSeam(index: number) {
    setSelectedSeam(index)
    setManual((previous) => ({ ...previous, [index]: previous[index]?.slice(0, -1) }))
  }

  function rememberFinish(edit: ReceiptEdit | null) {
    if (!finishSource) return
    // Retain the adjustment in image-relative coordinates when seams change the output size.
    const relative = edit && scaleReceiptEdit(edit, 1 / finishSource.width, 1 / finishSource.height)
    if (straight.enabled) straight.saveEdit(relative)
    else setFinishEdit(relative)
  }

  function closeFinish(edit: ReceiptEdit | null) {
    rememberFinish(edit)
    setFinishing(false)
    setActualSize(false)
  }

  function reset() {
    if (onSave && hasUnsavedCapture && !window.confirm('保存していない撮影画像を破棄して、新しく撮影しますか？')) return
    setShooting(false)
    setShots([])
    setPending(null)
    setReplacement(null)
    setManual({})
    setSelectedSeam(undefined)
    setReviewingReceipt(false)
    setReceiptComplete(false)
    setActualSize(false)
    setFinishing(false)
    setFinishEdit(null)
    setCaptureError('')
    setSaveError('')
    setCopied(false)
  }

  async function confirmReceipt() {
    if (!finished || !canFinish || savingRef.current) return
    if (!onSave) {
      setSelectedSeam(null)
      setReceiptComplete(true)
      return
    }
    savingRef.current = true
    setSaving(true)
    setSaveError('')
    try {
      const renderPages = straight.source?.renderPages
      const destination = await onSave({ originals: shots.map((shot) => shot.image), image: finished, guideWidth: frameWidth,
        finish: finishEdit, seams: resolvedSeams.map((seam) => seam.adjustment),
        displayPages: renderPages ? () => renderPages(finishEdit) : undefined })
      leaveCommitted.current = true
      window.location.replace(destination)
    } catch {
      savingRef.current = false
      leaveCommitted.current = false
      setSaving(false)
      setSaveError('保存できませんでした。撮影画像と仕上がりは保持されています。もう一度「レシートを保存」を押してください。')
    }
  }

  const metrics = [
    `プレビュー開始 ${Math.round(camera.milliseconds)} ms（許可操作を含む）`,
    ...shots.map((shot, index) => `区間 ${index + 1} 元映像 ${shot.sourceWidth}×${shot.sourceHeight}、作業画像 ${shot.image.width}×${shot.image.height}、取得 ${shot.elapsedMs.toFixed(1)} ms`),
    ...stitchShots.map((shot, index) => `区間 ${index + 1} 撮影枠幅 ${shots[index].guideWidth?.toFixed(0) ?? '—'} px、切り抜き幅 ${(shot.crop.width * shot.image.width).toFixed(0)} px、紙幅 ${shot.paperWidth?.toFixed(0) ?? '未確定'} px、基準倍率 ${(segmentSourceWidth(stitchShots[0]) / segmentSourceWidth(shot)).toFixed(2)}×`),
    ...segments.map(({ shot, angle, taper, bands, error }, index) => `区間 ${index + 1} ${shot.rectified ? '透視補正あり' : shot.reviewSeam ? '紙端を要確認' : '回転・縮尺で整列'}${angle === undefined ? ''
      : `、傾き ${angle.toFixed(1)}°、上下の幅差 ${(taper! * 100).toFixed(1)}%、紙端 ${bands} 帯、最大残差 ${(error! * 100).toFixed(1)}%`}`),
    ...seams.map((seam, index) => `継ぎ目 ${index + 1} ${resolvedSeams[index].needsReview ? '確認待ち'
      : manual[index]?.at(-1) ? '手動' : '自動候補'} ${Math.round((resolvedSeams[index].needsReview && !manual[index]?.at(-1)
      ? seam.fraction : resolvedSeams[index].adjustment.fraction) * 100)}%、一致度 ${seam.score.toFixed(2)}、候補差 ${seam.margin.toFixed(2)}、細部 ${seam.detail?.toFixed(2) ?? '—'}${seam.compensated ? '、明暗差を補正して照合' : ''}`),
    ...print.map((entry, i) => {
      const pose = entry?.adjustment
      return `印字照合 ${i + 1} ${entry?.reason ?? '処理中'}、支持点 ${entry?.count ?? 0}/${entry?.matches ?? 0}、誤差 ${entry?.error?.toFixed(2) ?? '—'} px、${Math.round(entry?.elapsed ?? 0)} ms`
        + (entry?.verified ? `、再確認 ${entry.verified} 点、印字相関 ${entry.correlation?.toFixed(2) ?? '—'}` : '')
        + (pose ? `、倍率 ${pose.scale.toFixed(3)}、回転 ${(pose.rotation * 180 / Math.PI).toFixed(2)}°、重なり ${(pose.fraction * 100).toFixed(1)}%` : '')
    }),
    ...(result.image ? [`結果 ${result.image.outputSize.width}×${result.image.outputSize.height}、確認表示 ${result.image.canvas.width}×${result.image.canvas.height}、描画 ${result.image.milliseconds.toFixed(1)} ms`] : []),
    ...(showDiagnostics && straight.control?.metrics ? [straight.control.metrics] : []),
    ...(result.image?.plan.diagnostics ?? []),
    ...stitchShots.flatMap((shot, i) => shot.paperLog?.map(line => `区間 ${i + 1} ${line}`) ?? []),
    `CanvasのRGBA理論量 ${((shots.reduce((bytes, shot) => bytes + shot.image.width * shot.image.height * 4, 0)
      + stitchShots.reduce((bytes, shot, index) => bytes + (shot.image === shots[index].image ? 0 : shot.image.width * shot.image.height * 4), 0)
      + (result.image ? result.image.canvas.width * result.image.canvas.height * 4 : 0)) / 1024 ** 2).toFixed(1)} MiB（映像・描画中の複製を除く）`,
  ]

  if (saving) return <main className="p07"><h1>レシートを撮影</h1><p role="status">レシートを保存しています</p></main>

  return (
    <main className={shooting ? 'p07 p07--camera' : 'p07'}>
      {!shooting && <h1>{onSave ? 'レシートを撮影' : '撮影と合成の試作'}</h1>}
      {shooting && (
        <>
          <header className="p07-actions p07-camera-header">
            <button type="button" onClick={() => { setShooting(false); setReplacement(null) }}>閉じる</button>
            {shots.length > 0 && <span>{shots.length} 区間を撮影済み</span>}
          </header>
          <div className="p07-video" style={{ '--ratio': camera.width ? camera.width / camera.height : 0.75 } as CSSProperties}>
            <video ref={video} muted playsInline aria-label="カメラ映像" />
            {camera.width > 0 && (
              <div
                className="p07-guide"
                data-status={guide.status}
                style={{
                  left: `${frame.left * 100}%`, top: `${frame.top * 100}%`,
                  width: `${frame.width * 100}%`, height: `${frame.height * 100}%`,
                }}
              >
                {overlay && (
                  <div className="p07-overlap" style={{ height: `${overlayFraction * 100}%` }}>
                    <img src={overlay.src} alt="" style={{ width: `${overlayWidth}%` }} />
                    <span>↓ 下へ動かし同じ行を重ねる</span>
                  </div>
                )}
              </div>
            )}
          </div>
          {camera.error ? (
            <div role="alert">
              <p>{camera.error}</p>
              <button type="button" onClick={() => openCamera(replacement)}>再試行</button>
            </div>
          ) : (
            <div className="p07-shutter-area">
              <p role="status">{camera.width ? guide.label : 'カメラを開いています'}</p>
              <button
                type="button" className="p07-shutter" onClick={capture}
                disabled={!camera.width || !guide.canCapture} aria-label="撮影"
              />
            </div>
          )}
          {captureError && <p role="alert">{captureError}</p>}
          {showDiagnostics && <QualityDiagnostics history={readingHistory} stale={stale} />}
        </>
      )}
      {pending && (
        <>
          <h2>撮影した画像を確認</h2>
          {pending.reviewSeam && (shots.length > 1 || (shots.length === 1 && replacement === null))
            && <p>紙の左右と文字を確認してください。必要な場合はここで撮り直せます。</p>}
          <ImagePreview canvas={pending.image} label="撮影した候補画像" />
          {showDiagnostics && <QualityDiagnostics history={readingHistory} stale={false} />}
          <div className="p07-actions">
            <button type="button" onClick={() => { setPending(null); openCamera(replacement) }}>撮り直す</button>
            {replacement === null && shots.length + 1 < maxSegments && (
              <button type="button" onClick={() => accept(true)}>撮影を続ける</button>
            )}
            <button className="p07-primary" type="button" onClick={() => accept(false)}>
              {replacement === null ? '撮影を完了' : 'この画像に差し替える'}
            </button>
            {replacement !== null && (
              <button type="button" onClick={() => { setPending(null); setReplacement(null) }}>差し替えをやめる</button>
            )}
          </div>
        </>
      )}
      {!shooting && !pending && !shots.length && (
        <>
          <button className="p07-primary" type="button" onClick={() => openCamera()}>カメラを開く</button>
          <p>{onSave ? <a href="?view=receipts">一覧に戻る</a> : <a href="?p07=sample">印刷用ダミーレシート</a>}</p>
        </>
      )}
      {finishing && finishSource && initialFinish && (
        <ReceiptEditor key={String(straight.enabled)} straight={straight.control} saveCurrent={rememberFinish}
          diagnostics={showDiagnostics} image={finishSource} initial={initialFinish} saved={appliedFinish} onBack={closeFinish}
          onSeams={short ? undefined : (edit) => {
            closeFinish(edit)
            setSelectedSeam(undefined)
          }} />
      )}
      {matching && !shooting && !pending && <p role="status">印字を照合しています…</p>}
      {!matching && !finishing && !shooting && !pending && shots.length > 0 && (
        <>
          <h2>{receiptComplete ? 'レシート全体を確定しました' : short ? '撮影結果を確認' : '合成結果を確認'}</h2>
          {!short && !receiptComplete && (
            <section aria-label="継ぎ目一覧" className="p07-settings p07-seam-list">
              <h3>継ぎ目を選ぶ</h3>
              <ul>
                {resolvedSeams.map((seam, index) => (
                  <li key={index}>
                    <button type="button" aria-pressed={index === seamIndex} onClick={() => setSelectedSeam(index)}>
                      区間 {index + 1} と {index + 2} を調整
                    </button>
                    <span>{seam.needsReview ? (manual[index]?.at(-1) ? '再確認が必要' : '確認待ち') : manual[index]?.at(-1) ? '調整済み' : '自動'}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!receiptComplete && seamIndex >= 0 && (
            <SeamRecovery
              key={seamIndex} index={seamIndex}
              previous={stitchShots[seamIndex]} current={stitchShots[seamIndex + 1]}
              previousAdjustment={resolvedSeams[seamIndex - 1]?.adjustment}
              initial={resolvedSeams[seamIndex].adjustment}
              unresolved={resolvedSeams[seamIndex].needsReview}
              alignmentChanged={resolvedSeams[seamIndex].alignmentChanged}
              paperCheck={Boolean(stitchShots[seamIndex].reviewSeam || stitchShots[seamIndex + 1].reviewSeam)}
              onKeep={(adjustment) => keepSeam(seamIndex, adjustment)}
              onUndo={manual[seamIndex]?.length ? () => undoSeam(seamIndex) : undefined}
              onReset={manual[seamIndex]?.at(-1) ? () => keepSeam(seamIndex, null) : undefined}
              onRetake={() => openCamera(seamIndex + 1)}
              onClose={() => setSelectedSeam(null)}
            />
          )}
          {result.error && <p role="alert">{result.error}</p>}
          {!short && !receiptComplete && unresolved && !reviewingReceipt && (
            <button className="p07-primary" type="button" onClick={() => {
              setSelectedSeam(null)
              setReviewingReceipt(true)
            }}>レシート全体を確認</button>
          )}
          {finished && (
            <section aria-label="レシート全体の仕上がり">
              {shortResult && !shortResult.outline && !finishEdit && <p role="status">紙の境界が曖昧なため、撮影画像を表示しています。</p>}
              {saveError && <p role="alert">{saveError}</p>}
              <div className="p07-actions">
                {!receiptComplete && <button type="button" className="p07-primary" onClick={() => setFinishing(true)}>仕上がりを調整</button>}
                <button type="button" onClick={() => setActualSize(!actualSize)}>
                  {actualSize ? '幅に合わせる' : short ? '閲覧用に拡大' : '原寸で確認'}
                </button>
                {short && !receiptComplete && <button type="button" onClick={() => openCamera(0)}>撮り直す</button>}
              </div>
              <ImagePreview canvas={finished} label={short ? 'レシートの仕上がり' : '合成結果'} originalSize={actualSize} />
              {straight.source?.renderPages && <p>確認画面では縮小表示しています。保存後は画像を縦につなげて原寸の情報を確認できます。</p>}
              {!receiptComplete && reviewingReceipt && unresolved && (
                <p role="status">確認が必要な継ぎ目を含んでいます。文字の欠けや重複を全体で確認してください。</p>
              )}
              {!canFinish && <p role="alert">仕上がりを調整して、切り抜き枠の中に画像を戻してください。</p>}
              <div className="p07-actions">
                {receiptComplete ? <button type="button" onClick={() => setReceiptComplete(false)}>調整に戻る</button>
                  : <button type="button" className="p07-primary" disabled={!canFinish} onClick={() => void confirmReceipt()}>
                    {onSave ? 'レシートを保存' : 'レシート全体を確定'}
                  </button>}
              </div>
            </section>
          )}
          {shots.length > 1 && !receiptComplete && <details className="p07-settings" open={Boolean(result.error)}>
            <summary>撮影した区間を確認</summary>
            {shots.map((shot, index) => (
              <div className="p07-section" key={index}>
                <h3>区間 {index + 1}</h3>
                <ImagePreview canvas={shot.image} label={`区間 ${index + 1} の撮影画像`} />
                <button type="button" onClick={() => openCamera(index)}>区間 {index + 1} を撮り直す</button>
              </div>
            ))}
          </details>}
          {!short && (!onSave || showDiagnostics) && <details className="p07-settings">
            <summary>検証記録</summary>
            <ul>{metrics.map((line, i) => <li key={i}>{line}</li>)}</ul>
            <button type="button" onClick={async () => {
              try {
                await navigator.clipboard.writeText(metrics.join('\n'))
                setCopied(true)
              } catch {
                setCopied(false)
              }
            }}>測定値をコピー</button>
            {copied && <span role="status"> コピーしました</span>}
          </details>}
          <div className="p07-actions">
            {!short && !receiptComplete && shots.length < maxSegments && <button type="button" onClick={() => openCamera()}>撮影を追加</button>}
            <button type="button" onClick={reset}>{onSave ? '新しく撮影' : '新しい試作を開始'}</button>
          </div>
        </>
      )}
      {!shooting && !pending && (!onSave || showDiagnostics) && (
        <details className="p07-settings">
          <summary>試験条件</summary>
          <label>撮影枠の幅
            <select value={frameWidth} disabled={shots.length > 0} onChange={(event) => setFrameWidth(Number(event.target.value))}>
              <option value="0.60">狭い</option><option value="0.72">標準</option><option value="0.84">広い</option>
            </select>
          </label>
          <label>重ね表示の高さ
            <select value={overlayFraction} onChange={(event) => setOverlayFraction(Number(event.target.value))}>
              <option value="0.20">20%</option><option value="0.25">25%</option><option value="0.30">30%</option>
            </select>
          </label>
        </details>
      )}
    </main>
  )
}
