import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  captureFrame, changesPose, createResult, guideFrame, inspectReceipt,
  makeSamplers, maxSegments, neutralPose, overlapPreview,
} from './images'
import type { Correction, SeamAdjustment, Shot } from './images'
import { ImagePreview } from './ImagePreview'
import { findOverlap } from './overlap'
import { SeamRecovery } from './SeamRecovery'
import { useCamera } from './useCamera'
import './prototype.css'

const defaultCorrection: Correction = { crop: true, degrees: 0, contrast: false }

function correctionMessage(shot: Shot, cropEnabled: boolean) {
  if (!cropEnabled) return '枠の切り抜きと自動補正はオフです。'
  switch (shot.crop.alignment) {
    case 'edges': return '紙の両端を確認できなかったため、枠のまま切り抜きました。'
    case 'width': return '紙と枠の幅が合わなかったため、枠のまま切り抜きました。'
    case 'bounds': return '傾きや位置が補正範囲を超えたため、枠のまま切り抜きました。'
    case 'checked': {
      const degrees = Math.abs(shot.crop.rotation) * 180 / Math.PI
      return degrees >= 0.25
        ? `紙の位置を合わせ、傾きを約 ${degrees.toFixed(1)}°補正しました。`
        : '紙の位置に合わせて切り抜きました。傾きは小さく、回転はほとんど加えていません。'
    }
  }
}

export function Prototype() {
  const [shooting, setShooting] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [shots, setShots] = useState<Shot[]>([])
  const [pending, setPending] = useState<Shot | null>(null)
  const [replacement, setReplacement] = useState<number | null>(null)
  const [manual, setManual] = useState<Partial<Record<number, SeamAdjustment>>>({})
  const [selectedSeam, setSelectedSeam] = useState<number | null>(null)
  const [frameWidth, setFrameWidth] = useState(0.72)
  const [overlayFraction, setOverlayFraction] = useState(0.25)
  const [correction, setCorrection] = useState(defaultCorrection)
  const [actualSize, setActualSize] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [captureError, setCaptureError] = useState('')
  const [copied, setCopied] = useState(false)
  const [guide, setGuide] = useState({ label: '上端と左右を枠に合わせて', status: 'align' })
  const sampler = useRef<ReturnType<typeof makeSamplers> | null>(null)
  const camera = useCamera(shooting, attempt)
  const { video } = camera
  const frame = useMemo(() => guideFrame(frameWidth), [frameWidth])
  const previous = shots[(replacement ?? shots.length) - 1]
  const overlay = useMemo(() => previous && overlapPreview(previous, overlayFraction), [previous, overlayFraction])
  const seams = useMemo(() => shots.slice(1).map((shot, index) => {
    const previous = shots[index]
    return findOverlap(previous.profile, shot.profile, { previous: previous.detail, current: shot.detail })
  }), [shots])
  const unresolvedIndex = seams.findIndex((seam, index) => !manual[index] && (!seam.confident || changesPose(manual[index - 1])))
  const unresolved = unresolvedIndex >= 0
  const seamIndex = selectedSeam ?? unresolvedIndex
  const short = shots.length === 1
  const autoCorrection = short ? correctionMessage(shots[0], correction.crop) : null
  const result = useMemo(() => {
    if (!shots.length || shooting || pending || unresolved) return {}
    try {
      return { image: createResult(shots, seams.map((seam, index) => manual[index] ?? seam.fraction), correction) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : '合成を続けられませんでした。' }
    }
  }, [shots, shooting, pending, unresolved, seams, manual, correction])

  useEffect(() => {
    if (!shooting || !camera.width) return
    const element = video.current
    if (!element) return
    const samplers = sampler.current ?? makeSamplers()
    sampler.current = samplers
    let goodFrames = 0
    const timer = window.setInterval(() => {
      if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
      const size = { width: element.videoWidth, height: element.videoHeight }
      const { brightness, contrast, profile, detail, edges } = inspectReceipt(element, size, frame, samplers)
      let label = ''
      if (brightness < 65) label = 'もう少し明るくして'
      else if (!edges) label = '紙の左右が見えるよう枠に合わせて'
      else if (edges.fraction > frame.width + 0.02) label = '紙の左右が入るよう少し離して'
      else if (edges.fraction < frame.width - 0.17) label = '文字が読めるよう少し近づけて'
      else if (contrast < 3) label = '紙を枠に合わせ、ピントを待って'
      else if (previous && !findOverlap(previous.profile, profile, { previous: previous.detail, current: detail }).confident) {
        label = '前の画像と同じ文字が少し入るように'
      }
      goodFrames = label ? 0 : goodFrames + 1
      const next = label
        ? { label, status: 'adjust' }
        : goodFrames >= 2
          ? { label: '✓ 撮影できます', status: 'ready' }
          : { label: 'そのまま止めて', status: 'align' }
      setGuide((current) => current.label === next.label ? current : next)
    }, 250)
    return () => window.clearInterval(timer)
  }, [shooting, camera.width, camera.height, video, frame, previous])

  function openCamera(target: number | null = null) {
    setSelectedSeam(null)
    setReplacement(target)
    setCaptureError('')
    setGuide({ label: target !== 0 && shots.length ? '前の画像と同じ文字を重ねて' : '上端と左右を枠に合わせて', status: 'align' })
    setAttempt((value) => value + 1)
    setShooting(true)
  }

  function capture() {
    const element = video.current
    if (!element || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !element.videoWidth) return
    try {
      const samplers = sampler.current ?? makeSamplers()
      sampler.current = samplers
      const size = { width: element.videoWidth, height: element.videoHeight }
      const { crop, profile, detail } = inspectReceipt(element, size, frame, samplers)
      setPending(captureFrame(element, crop, profile, detail))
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
      discardManualFrom(Math.max(0, replacement - 1))
    }
    setPending(null)
    setReplacement(null)
    setShowOriginal(false)
    setCopied(false)
    if (continueShooting) openCamera()
  }

  function discardManualFrom(index: number, adjustment?: SeamAdjustment) {
    const retained = Object.fromEntries(Object.entries(manual).filter(([key]) => Number(key) < index))
    setManual(adjustment ? { ...retained, [index]: adjustment } : retained)
    setSelectedSeam(null)
  }

  function reset() {
    setShooting(false)
    setShots([])
    setPending(null)
    setReplacement(null)
    setManual({})
    setSelectedSeam(null)
    setCorrection(defaultCorrection)
    setActualSize(false)
    setShowOriginal(false)
    setCaptureError('')
    setCopied(false)
  }

  const metrics = [
    `プレビュー開始 ${Math.round(camera.milliseconds)} ms（許可操作を含む）`,
    ...shots.map((shot, index) => `区間 ${index + 1} 元映像 ${shot.sourceWidth}×${shot.sourceHeight}、作業画像 ${shot.image.width}×${shot.image.height}、取得 ${shot.elapsedMs.toFixed(1)} ms`),
    ...(autoCorrection ? [autoCorrection] : []),
    ...seams.map((seam, index) => `継ぎ目 ${index + 1} ${manual[index] ? '手動' : seam.confident && !changesPose(manual[index - 1]) ? '自動候補' : '確認待ち'} ${Math.round((manual[index]?.fraction ?? seam.fraction) * 100)}%、一致度 ${seam.score.toFixed(2)}、候補差 ${seam.margin.toFixed(2)}、細部 ${seam.detail?.toFixed(2) ?? '—'}`),
    ...(result.image ? [`結果 ${result.image.canvas.width}×${result.image.canvas.height}、描画 ${result.image.milliseconds.toFixed(1)} ms`] : []),
    `CanvasのRGBA理論量 ${((shots.reduce((bytes, shot) => bytes + shot.image.width * shot.image.height * 4, 0)
      + (result.image ? result.image.canvas.width * result.image.canvas.height * 4 : 0)) / 1024 ** 2).toFixed(1)} MiB（映像・描画中の複製を除く）`,
  ]

  return (
    <main className={shooting ? 'p07 p07--camera' : 'p07'}>
      {!shooting && <h1>撮影と合成の試作</h1>}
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
                    <img src={overlay} alt="" />
                    <span>前の画像</span>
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
                disabled={!camera.width} aria-label="撮影"
              />
            </div>
          )}
          {captureError && <p role="alert">{captureError}</p>}
        </>
      )}
      {pending && (
        <>
          <h2>撮影した画像を確認</h2>
          <ImagePreview canvas={pending.image} label="撮影した候補画像" />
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
          <p>暗めの台にダミーレシートを置いて、枠に合わせます。長い場合は区間ごとに続けて撮影します。</p>
          <p><a href="?p07=sample">印刷用ダミーレシート</a></p>
        </>
      )}
      {!shooting && !pending && shots.length > 0 && (
        <>
          <h2>{shots.length > 1 ? '合成結果を確認' : '撮影結果を確認'}</h2>
          {seamIndex >= 0 && (
            <SeamRecovery
              key={seamIndex} index={seamIndex}
              previous={shots[seamIndex]} current={shots[seamIndex + 1]}
              previousAdjustment={manual[seamIndex - 1]}
              initial={manual[seamIndex] ?? {
                ...neutralPose,
                fraction: seams[seamIndex].score >= 0.6 ? seams[seamIndex].fraction : overlayFraction,
              }}
              unresolved={unresolvedIndex === seamIndex}
              onApply={(adjustment) => discardManualFrom(seamIndex, adjustment)}
              onRetake={() => openCamera(seamIndex + 1)}
              onCancel={selectedSeam === null ? undefined : () => setSelectedSeam(null)}
            />
          )}
          {result.error && <p role="alert">{result.error}</p>}
          {result.image && (
            <>
              <div className="p07-actions">
                {short && (
                  <>
                    <button type="button" aria-pressed={showOriginal} onClick={() => setShowOriginal(true)}>補正前</button>
                    <button type="button" aria-pressed={!showOriginal} onClick={() => setShowOriginal(false)}>補正後</button>
                  </>
                )}
                <button type="button" onClick={() => setActualSize(!actualSize)}>
                  {actualSize ? '幅に合わせる' : '原寸で確認'}
                </button>
              </div>
              {short && <p role="status">{showOriginal ? '撮影時の画像を表示しています。' : autoCorrection}</p>}
              <ImagePreview canvas={short && showOriginal ? shots[0].image : result.image.canvas}
                label={short ? (showOriginal ? '補正前の画像' : '補正後の画像') : '合成結果'} originalSize={actualSize} />
              <details className="p07-settings">
                <summary>補正を調整</summary>
                {short && (
                  <label><input type="checkbox" checked={correction.crop}
                    onChange={(event) => setCorrection({ ...correction, crop: event.target.checked })} />枠で切り抜く</label>
                )}
                <label><input type="checkbox" checked={correction.contrast}
                  onChange={(event) => setCorrection({ ...correction, contrast: event.target.checked })} />白黒とコントラスト補正</label>
              </details>
            </>
          )}
          {shots.length > 1 && <details className="p07-settings" open={Boolean(result.error)}>
            <summary>区間と継ぎ目を確認</summary>
            {shots.map((shot, index) => (
              <div className="p07-section" key={index}>
                <h3>区間 {index + 1}</h3>
                <ImagePreview canvas={shot.image} label={`区間 ${index + 1} の撮影画像`} />
                <button type="button" onClick={() => openCamera(index)}>区間 {index + 1} を撮り直す</button>
                {index > 0 && (
                  <div className="p07-settings">
                    <p>区間 {index} と {index + 1} の重なり</p>
                    <button type="button" onClick={() => setSelectedSeam(index - 1)}>この継ぎ目を調整</button>
                    {manual[index - 1] && <button type="button" onClick={() => discardManualFrom(index - 1)}>自動候補に戻す</button>}
                  </div>
                )}
              </div>
            ))}
          </details>}
          <details className="p07-settings">
            <summary>検証記録</summary>
            <ul>{metrics.map((line) => <li key={line}>{line}</li>)}</ul>
            <button type="button" onClick={async () => {
              try {
                await navigator.clipboard.writeText(metrics.join('\n'))
                setCopied(true)
              } catch {
                setCopied(false)
              }
            }}>測定値をコピー</button>
            {copied && <span role="status"> コピーしました</span>}
          </details>
          <div className="p07-actions">
            {shots.length < maxSegments && <button type="button" onClick={() => openCamera()}>撮影を追加</button>}
            <button type="button" onClick={reset}>新しい試作を開始</button>
          </div>
        </>
      )}
      {!shooting && !pending && (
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
