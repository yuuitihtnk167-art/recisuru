import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  captureFrame, compareOverlap, createResult, guideFrame, inspectReceipt,
  makeSamplers, maxSegments, overlapPreview,
} from './images'
import type { Correction, Shot } from './images'
import { findOverlap } from './overlap'
import { useCamera } from './useCamera'
import './prototype.css'

const defaultCorrection: Correction = { crop: true, degrees: 0, contrast: false }

function ImagePreview({ canvas, label, originalSize = false }: {
  canvas: HTMLCanvasElement; label: string; originalSize?: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = container.current
    if (!host) return
    host.replaceChildren(canvas)
    return () => host.replaceChildren()
  }, [canvas])
  return (
    <div
      className={originalSize ? 'p07-image p07-image--actual' : 'p07-image'}
      ref={container}
      role="img"
      aria-label={label}
    />
  )
}

export function Prototype() {
  const [shooting, setShooting] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [shots, setShots] = useState<Shot[]>([])
  const [pending, setPending] = useState<Shot | null>(null)
  const [replacement, setReplacement] = useState<number | null>(null)
  const [manual, setManual] = useState<Record<number, number>>({})
  const [seamDraft, setSeamDraft] = useState<{ index: number; fraction: number } | null>(null)
  const [frameWidth, setFrameWidth] = useState(0.72)
  const [overlayFraction, setOverlayFraction] = useState(0.25)
  const [correction, setCorrection] = useState(defaultCorrection)
  const [actualSize, setActualSize] = useState(false)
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
  const unresolvedIndex = seams.findIndex((seam, index) => manual[index] === undefined && !seam.confident)
  const unresolved = unresolvedIndex >= 0
  const seamImages = useMemo(() => seamDraft
    ? compareOverlap(shots[seamDraft.index], shots[seamDraft.index + 1], seamDraft.fraction)
    : null, [shots, seamDraft])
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
    setSeamDraft(null)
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
      const adjusted = { ...manual }
      delete adjusted[replacement - 1]
      delete adjusted[replacement]
      setManual(adjusted)
    }
    setPending(null)
    setReplacement(null)
    setCopied(false)
    if (continueShooting) openCamera()
  }

  function reset() {
    setShooting(false)
    setShots([])
    setPending(null)
    setReplacement(null)
    setManual({})
    setSeamDraft(null)
    setCorrection(defaultCorrection)
    setActualSize(false)
    setCaptureError('')
    setCopied(false)
  }

  const metrics = [
    `プレビュー開始 ${Math.round(camera.milliseconds)} ms（許可操作を含む）`,
    ...shots.map((shot, index) => `区間 ${index + 1} 元映像 ${shot.sourceWidth}×${shot.sourceHeight}、作業画像 ${shot.image.width}×${shot.image.height}、取得 ${shot.elapsedMs.toFixed(1)} ms`),
    ...seams.map((seam, index) => `継ぎ目 ${index + 1} ${manual[index] !== undefined ? '手動' : seam.confident ? '自動候補' : '確認待ち'} ${Math.round((manual[index] ?? seam.fraction) * 100)}%、一致度 ${seam.score.toFixed(2)}、候補差 ${seam.margin.toFixed(2)}、細部 ${seam.detail?.toFixed(2) ?? '—'}`),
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
          {unresolved && !seamDraft && (
            <section className="p07-settings">
              <p role="alert">区間 {unresolvedIndex + 1} と {unresolvedIndex + 2} の重なりを確認できませんでした。</p>
              <div className="p07-actions">
                <button className="p07-primary" type="button" onClick={() => setSeamDraft({
                  index: unresolvedIndex,
                  fraction: seams[unresolvedIndex].score >= 0.6 ? seams[unresolvedIndex].fraction : overlayFraction,
                })}>この継ぎ目を調整</button>
                <button type="button" onClick={() => openCamera(unresolvedIndex + 1)}>区間 {unresolvedIndex + 2} を撮り直す</button>
              </div>
            </section>
          )}
          {seamDraft && seamImages && (
            <fieldset className="p07-settings">
              <legend>区間 {seamDraft.index + 1} と {seamDraft.index + 2} をつなぐ</legend>
              <p>同じ文字が同じ高さに並ぶよう調整します。同じ文字が見つからなければ撮り直してください。</p>
              <div className="p07-seam-preview">
                <figure><figcaption>前の下端</figcaption><ImagePreview canvas={seamImages[0]} label="前の区間の下端" /></figure>
                <figure><figcaption>次の上端</figcaption><ImagePreview canvas={seamImages[1]} label="次の区間の上端" /></figure>
              </div>
              <label>重なり {Math.round(seamDraft.fraction * 100)}%
                <input type="range" min="0.10" max="0.45" step="0.01" value={seamDraft.fraction}
                  onChange={(event) => setSeamDraft({ ...seamDraft, fraction: Number(event.target.value) })} />
              </label>
              <div className="p07-actions">
                <button className="p07-primary" type="button" onClick={() => {
                  setManual({ ...manual, [seamDraft.index]: seamDraft.fraction })
                  setSeamDraft(null)
                }}>この継ぎ目を適用</button>
                <button type="button" onClick={() => openCamera(seamDraft.index + 1)}>区間 {seamDraft.index + 2} を撮り直す</button>
                <button type="button" onClick={() => setSeamDraft(null)}>キャンセル</button>
              </div>
            </fieldset>
          )}
          {result.error && <p role="alert">{result.error}</p>}
          {result.image && (
            <>
              <div className="p07-actions">
                <button type="button" onClick={() => setActualSize(!actualSize)}>
                  {actualSize ? '幅に合わせる' : '原寸で確認'}
                </button>
              </div>
              <ImagePreview canvas={result.image.canvas} label={shots.length > 1 ? '合成結果' : '撮影結果'} originalSize={actualSize} />
              <fieldset className="p07-settings">
                <legend>補正の比較</legend>
                {shots.length === 1 && (
                  <>
                    <label><input type="checkbox" checked={correction.crop}
                      onChange={(event) => setCorrection({ ...correction, crop: event.target.checked })} />枠で切り抜く</label>
                    <label>傾き {correction.degrees}°
                      <input type="range" min="-12" max="12" step="0.5" value={correction.degrees}
                        onChange={(event) => setCorrection({ ...correction, degrees: Number(event.target.value) })} />
                    </label>
                  </>
                )}
                <label><input type="checkbox" checked={correction.contrast}
                  onChange={(event) => setCorrection({ ...correction, contrast: event.target.checked })} />白黒とコントラスト補正</label>
              </fieldset>
            </>
          )}
          <details className="p07-settings" open={Boolean(result.error)}>
            <summary>区間と継ぎ目を確認</summary>
            {shots.map((shot, index) => (
              <div className="p07-section" key={index}>
                <h3>区間 {index + 1}</h3>
                <ImagePreview canvas={shot.image} label={`区間 ${index + 1} の撮影画像`} />
                <button type="button" onClick={() => openCamera(index)}>区間 {index + 1} を撮り直す</button>
                {index > 0 && (
                  <div className="p07-settings">
                    <p>区間 {index} と {index + 1} の重なり</p>
                    <button type="button" onClick={() => setSeamDraft({
                      index: index - 1,
                      fraction: manual[index - 1] ?? (seams[index - 1].score >= 0.6 ? seams[index - 1].fraction : overlayFraction),
                    })}>重なりを手動で調整</button>
                    {manual[index - 1] !== undefined && (
                        <button type="button" onClick={() => {
                          const updated = { ...manual }
                          delete updated[index - 1]
                          setManual(updated)
                        }}>自動候補に戻す</button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </details>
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
