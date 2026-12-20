import { context2d, inspectReceipt, makeCanvas } from './images'
import type { Crop, Frame, locatePaperEdges, makeSamplers } from './images'
import { detectPaperOutline } from './paperOutline'

type GuideMode = 'short' | 'long'
type CaptureMode = GuideMode | 'auto'
export type Guide = { label: string; status: 'align' | 'blocked' | 'caution' | 'ready'; canCapture: boolean }
export type QualityReading = {
  name: string
  value: string
  limit: string
  state: 'pass' | 'block' | 'idle' | 'guide'
}
export type CaptureDiagnostics = {
  mode: GuideMode
  guide: Guide
  leadingBlocker: string | null
  leadingNotice: string | null
  readings: QualityReading[]
}
export const initialGuide: Guide = { label: '映像を確認しています', status: 'align', canCapture: false }

const degrees = 180 / Math.PI
const guidance = { paperLuma: 42, motion: 7, border: 0.025, shortAngle: 14, shortTaper: 0.34, shortSkew: 20, longAngle: 5, longTaper: 0.08 }
const percent = (value: number) => `${(value * 100).toFixed(1)}%`
const decimal = (value: number) => value.toFixed(1)

function movement(sample: HTMLCanvasElement, ctx: CanvasRenderingContext2D, previous: Uint8Array | null) {
  const { width, height } = ctx.canvas
  ctx.drawImage(sample, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height).data
  const gray = new Uint8Array(width * height)
  let signedDifference = 0
  for (let index = 0; index < gray.length; index++) {
    const offset = index * 4
    gray[index] = (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / 3
    if (previous) signedDifference += gray[index] - previous[index]
  }
  if (!previous) return { gray, motion: null, exposureShift: null }
  const exposureShift = signedDifference / gray.length
  let difference = 0
  for (let index = 0; index < gray.length; index++) difference += Math.abs(gray[index] - previous[index] - exposureShift)
  return { gray, motion: difference / gray.length, exposureShift }
}

type Point = { x: number; y: number }
function paperBrightness(image: HTMLCanvasElement, area: Point[]) {
  const [tl, tr, br, bl] = area
  const ctx = context2d(image)
  const { width, height } = image
  const { data } = ctx.getImageData(0, 0, width, height)
  const levels: number[] = []
  for (let row = 2; row <= 8; row++) {
    const v = row / 10
    for (let col = 2; col <= 8; col++) {
      const u = col / 10
      const x = (tl.x * (1 - u) + tr.x * u) * (1 - v) + (bl.x * (1 - u) + br.x * u) * v
      const y = (tl.y * (1 - u) + tr.y * u) * (1 - v) + (bl.y * (1 - u) + br.y * u) * v
      const offset = (Math.min(height - 1, Math.floor(y * height)) * width + Math.min(width - 1, Math.floor(x * width))) * 4
      levels.push((data[offset] + data[offset + 1] + data[offset + 2]) / 3)
    }
  }
  return levels.sort((a, b) => a - b)[Math.floor(levels.length * 0.8)]
}

function direction(horizontal: number, vertical: number) {
  return Math.abs(horizontal) >= Math.abs(vertical)
    ? (horizontal > 0 ? '→ スマートフォンを右へ' : '← スマートフォンを左へ')
    : (vertical > 0 ? '↓ スマートフォンを下へ' : '↑ スマートフォンを上へ')
}

function segmentGeometry(edges: ReturnType<typeof locatePaperEdges>, crop: Crop, aspect: number) {
  if (!edges) return null
  const { upper, lower } = edges
  const centerX = crop.left + crop.width / 2, centerY = crop.top + crop.height / 2
  const sidePositions = [crop.top, crop.top + crop.height].flatMap((y) => (['left', 'right'] as const).map((side) => {
    const x = upper[side] + (lower[side] - upper[side]) * (y - upper.y) / edges.span
    return (x - centerX) * Math.cos(crop.rotation) - (y - centerY) * Math.sin(crop.rotation) / aspect
  }))
  return {
    offset: edges.center - 0.5,
    margin: Math.min(edges.left, 1 - edges.right),
    angle: Math.atan2(edges.tilt * aspect, edges.span) * degrees,
    cropMargin: crop.width / 2 - Math.max(...sidePositions.map(Math.abs)),
  }
}

function evaluate(
  inspected: ReturnType<typeof inspectReceipt>, frame: Frame, aspect: number, captureMode: CaptureMode,
  record: boolean, motion: number | null, exposureShift: number | null,
) {
  const { edges, sample, brightness, contrast, crop } = inspected
  const corners = captureMode !== 'long' ? detectPaperOutline(sample, true) : null
  const mode = captureMode === 'auto' ? (corners || !edges ? 'short' : 'long') : captureMode
  const sides = mode === 'long' ? edges : null
  // The first image can still become a segment after the shutter is pressed.
  const geometry = segmentGeometry(edges, crop, aspect)
  const useFullFrame = !geometry || geometry.cropMargin < 0.005
  const reviewSeam = useFullFrame || (geometry !== null && edges !== null && (
    geometry.margin < guidance.border || Math.abs(geometry.angle) > 8
    || Math.abs(edges.taper) > 0.16 || edges.lineError > 0.034
  ))
  const area = corners ?? (sides ? [{ x: sides.left, y: 0.28 }, { x: sides.right, y: 0.28 },
    { x: sides.right, y: 0.72 }, { x: sides.left, y: 0.72 }] : null)
  const luma = paperBrightness(sample, area ?? [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }])
  const readings: QualityReading[] = []
  let blocker = ''
  let notice = ''
  let leadingBlocker: string | null = null
  let leadingNotice: string | null = null
  let noticePriority = -1
  function read(name: string, value: string, limit: string, state: QualityReading['state'], hint = '', priority = 0) {
    if (record) readings.push({ name, value, limit, state })
    if (state === 'block' && !blocker) {
      blocker = hint
      leadingBlocker = name
    }
    if (state === 'guide' && hint && priority > noticePriority) {
      notice = hint
      leadingNotice = name
      noticePriority = priority
    }
  }
  const nearlyBlack = !area && luma <= 5 && brightness <= 5 && contrast <= 0.2
  read('映像の暗転', nearlyBlack ? 'ほぼ黒一色' : '映像信号あり',
    '輪郭なし・明部と平均が5/255以下・明暗差0.2以下で撮影不可', nearlyBlack ? 'block' : 'pass',
    '映像がほぼ真っ黒です。カメラを紙に向け、光を当ててください。')
  read('明るさ', `${decimal(luma)}/255${area ? '' : '（中央の参考値）'}`,
    `紙の明部 ${guidance.paperLuma}/255 以上が目安`, luma < guidance.paperLuma ? 'guide' : area ? 'pass' : 'idle', '☀ 紙に光を当てると読みやすくなります')
  read('枠内平均輝度', `${decimal(brightness)}/255`, '参考値', 'idle')
  read('輪郭', area ? '検出' : '未確定', mode === 'short' ? '紙の四辺が目安' : '左右の紙端が目安', area ? 'pass' : 'guide',
    mode === 'short' ? '紙の四隅が画面に入っているか確認してください' : '紙の左右が画面に入っているか確認してください')

  if (corners) {
    const [tl, tr, br, bl] = corners
    const top = tr.x - tl.x, bottom = br.x - bl.x
    const left = bl.y - tl.y, right = br.y - tr.y
    const width = (top + bottom) / 2, height = (left + right) / 2
    const cx = (tl.x + tr.x + br.x + bl.x) / 4 - 0.5, cy = (tl.y + tr.y + br.y + bl.y) / 4 - 0.5
    const x = corners.map((point) => point.x), y = corners.map((point) => point.y)
    const margin = Math.min(...x, ...y, 1 - Math.max(...x), 1 - Math.max(...y))
    read('画面端の余白', percent(margin), `${percent(guidance.border)} 以上が目安`, margin < guidance.border ? 'guide' : 'pass',
      Math.max(Math.abs(cx), Math.abs(cy)) > 0.10 ? direction(cx, cy) : '↗ スマートフォンを紙から離して')
    read('位置', `横 ${percent(cx)}・縦 ${percent(cy)}`, '中心から18%は構図の目安', Math.max(Math.abs(cx), Math.abs(cy)) > 0.18 ? 'guide' : 'pass')
    const minWidth = Math.min(0.21, frame.width * 0.4)
    read('見かけの大きさ', `幅 ${percent(width)}・高さ ${percent(height)}`, `幅 ${percent(minWidth)}・高さ 16% 以上が目安`,
      width < minWidth || height < 0.16 ? 'guide' : 'pass', '↘ 文字が小さければ紙に近づけてください')
    const angle = Math.atan2(((tr.y - tl.y) + (br.y - bl.y)) / 2, width * aspect) * degrees
    const skew = Math.atan2(((bl.x - tl.x) + (br.x - tr.x)) * aspect / 2, height) * degrees
    const xTaper = (bottom - top) / width, yTaper = (right - left) / height
    const taper = Math.max(Math.abs(xTaper), Math.abs(yTaper))
    read('傾き', `${decimal(angle)}°`, `±${guidance.shortAngle}°が目安`, Math.abs(angle) > guidance.shortAngle ? 'guide' : 'pass',
      angle > 0 ? '↻ スマートフォンを右に回して' : '↺ スマートフォンを左に回して')
    read('台形のゆがみ', percent(taper), `${percent(guidance.shortTaper)} 以下が目安`, taper > guidance.shortTaper ? 'guide' : 'pass',
      Math.abs(xTaper) >= Math.abs(yTaper)
        ? (xTaper > 0 ? '↑ スマートフォンの上側を紙に近づけて' : '↓ スマートフォンの下側を紙に近づけて')
        : (yTaper > 0 ? '← スマートフォンの左側を紙に近づけて' : '→ スマートフォンの右側を紙に近づけて'))
    read('斜め方向のゆがみ', `${decimal(angle + skew)}°`, `±${guidance.shortSkew}°が目安`,
      Math.abs(angle + skew) > guidance.shortSkew ? 'guide' : 'pass', 'スマートフォンと紙を平行にすると読みやすくなります')
  } else if (sides && geometry) {
    const { offset, margin, angle, cropMargin } = geometry
    read('画面端の余白', percent(margin), `${percent(guidance.border)} 以上が目安`, margin < guidance.border ? 'guide' : 'pass', direction(offset, 0))
    read('位置', `横 ${percent(offset)}`, '中心から±18%が目安', Math.abs(offset) > 0.18 ? 'guide' : 'pass', direction(offset, 0))
    read('見かけの大きさ', `幅 ${percent(sides.fraction)}`, `${percent(frame.width - 0.25)}〜${percent(frame.width + 0.01)}が目安`,
      sides.fraction < frame.width - 0.25 || sides.fraction > frame.width + 0.01 ? 'guide' : 'pass',
      sides.fraction > frame.width + 0.01 ? '↗ スマートフォンを紙から離して' : '↘ スマートフォンを紙に近づけて')
    const geometryPriority = margin >= guidance.border && luma >= guidance.paperLuma ? 1 : 0
    read('傾き', `${decimal(angle)}°`, `±${guidance.longAngle}°が目安`, Math.abs(angle) > guidance.longAngle ? 'guide' : 'pass',
      angle < 0 ? '↻ スマートフォンを右に回して' : '↺ スマートフォンを左に回して', geometryPriority)
    read('台形のゆがみ', percent(sides.taper), `±${percent(guidance.longTaper)}が目安`, Math.abs(sides.taper) > guidance.longTaper ? 'guide' : 'pass',
      sides.taper > 0 ? '↑ スマートフォンの上側を紙に近づけて' : '↓ スマートフォンの下側を紙に近づけて', geometryPriority)
    read('紙端の直線性', percent(sides.lineError), '3.4% 以下が目安', sides.lineError > 0.034 ? 'guide' : 'pass', '紙を広げ、左右の端が見えるように')
    read('区間の切り抜き余白', percent(cropMargin), '0.5%未満の場合は撮影範囲を保持',
      useFullFrame ? 'guide' : 'pass', '左右の文字が入っているか確認してください')
  } else {
    for (const name of ['画面端の余白', '位置', '見かけの大きさ', '傾き', '台形のゆがみ',
      mode === 'short' ? '斜め方向のゆがみ' : '紙端の直線性']) {
      read(name, '未測定', '輪郭検出後に判定', 'idle')
    }
    if (mode === 'long') read('区間の切り抜き余白', '未測定', '輪郭検出後に判定', 'idle')
  }

  read('明暗差', decimal(contrast), '明部が70未満のとき 1.0 以上が目安',
    contrast < 1 && luma < 70 ? 'guide' : 'pass', '紙に光を当てると文字を確認しやすくなります')
  read('映像の動き', motion === null ? '比較待ち' : decimal(motion), `${guidance.motion} 以下が目安`,
    motion === null ? 'idle' : motion > guidance.motion ? 'guide' : 'pass', 'スマートフォンを軽く止めるとぶれを抑えられます')
  read('前フレームとの露出差', exposureShift === null ? '比較待ち' : decimal(exposureShift), '動きの判定から差し引く', 'idle')
  return { mode, blocker, notice, leadingBlocker, leadingNotice, readings, outline: corners, reviewSeam, useFullFrame }
}

export function inspectSavedFrame(inspected: ReturnType<typeof inspectReceipt>, frame: Frame, aspect: number) {
  return evaluate(inspected, frame, aspect, 'long', false, null, null)
}

export function createQualityCheck(record = false) {
  const motionContext = context2d(makeCanvas(48, 64), { willReadFrequently: true })
  let previous: Uint8Array | null = null
  let lastTime = -Infinity
  let canCapture = false
  let hint = ''
  let candidate = ''
  let candidateSince = -Infinity

  function check(video: HTMLVideoElement, frame: Frame, mode: CaptureMode, samplers: ReturnType<typeof makeSamplers>, at: number) {
    const size = { width: video.videoWidth, height: video.videoHeight }
    const inspected = inspectReceipt(video, size, frame, samplers)
    if (at - lastTime > 350) {
      previous = null
      hint = ''
      candidate = ''
    }
    const { gray, motion, exposureShift } = movement(inspected.sample, motionContext, previous)
    const { mode: guideMode, blocker, notice, leadingBlocker, leadingNotice, readings, outline, reviewSeam, useFullFrame } =
      evaluate(inspected, frame, size.width / size.height, mode, record, motion, exposureShift)
    previous = gray
    lastTime = at
    canCapture = !blocker
    if (notice !== candidate) {
      candidate = notice
      candidateSince = at
    }
    if (!hint || at - candidateSince >= 160) hint = candidate
    const guide: Guide = blocker ? { status: 'blocked', canCapture, label: blocker }
      : hint ? { status: 'caution', canCapture, label: `撮影できます。 ${hint}` }
        : { status: 'ready', canCapture, label: '✓ 撮影できます' }
    const diagnostics: CaptureDiagnostics | undefined = record ? {
      mode: guideMode, guide, leadingBlocker, leadingNotice,
      readings: [...readings, { name: '安定待ち', value: '0 ms', limit: '待機なし', state: 'idle' }],
    } : undefined
    return { guide, inspected, diagnostics, outline, reviewSeam, useFullFrame }
  }

  return { check, canRelease: (at: number) => canCapture && at - lastTime <= 350 }
}
