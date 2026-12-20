import { analysisRows, confirmCompensatedOverlap, detailColumns, findOverlap } from './overlap'
import type { PaperCorners } from './paperOutline'
import { applyReceiptEdit, initialReceiptEdit, scaleReceiptEdit } from './receiptGeometry'
import type { ReceiptEdit } from './receiptGeometry'
import type { PrintImage, Similarity } from './printMatch'

export const maxSegments = 6
const maxResultPixels = 10_000_000
const maxResultHeight = 8192

export type Frame = { left: number; top: number; width: number; height: number }
export type Crop = Frame & { rotation: number }
export type Shot = {
  image: HTMLCanvasElement
  crop: Crop
  profile: Float32Array
  detail: Float32Array
  sourceWidth: number
  sourceHeight: number
  elapsedMs: number
  guideWidth?: number
  paperWidth?: number
  reviewSeam?: boolean
  liveOutline?: PaperCorners
  rectified?: boolean
  paperLog?: string[]
  paperArea?: { left: number; right: number; top: number; bottom: number; bleed: number }
}

export function guideFrame(frameWidth: number): Frame {
  return { left: (1 - frameWidth) / 2, top: 0.09, width: frameWidth, height: 0.82 }
}

export function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function context2d(canvas: HTMLCanvasElement, options?: CanvasRenderingContext2DSettings) {
  const context = canvas.getContext('2d', options)
  if (!context) throw new Error('画像処理を開始できませんでした。')
  return context
}

export function analyzeFrame(
  source: HTMLCanvasElement | HTMLVideoElement,
  crop: Crop,
  context: CanvasRenderingContext2D,
  original?: { width: number; height: number },
) {
  const sourceWidth = original?.width ?? (source instanceof HTMLCanvasElement ? source.width : source.videoWidth)
  const sourceHeight = original?.height ?? (source instanceof HTMLCanvasElement ? source.height : source.videoHeight)
  const width = context.canvas.width
  const height = context.canvas.height
  context.clearRect(0, 0, width, height)
  drawCrop(context, source, sourceWidth, sourceHeight, crop, width, height)
  return analyzePixels(context)
}

function analyzePixels(context: CanvasRenderingContext2D, compensateExposure = false) {
  const { width, height } = context.canvas
  const pixels = context.getImageData(0, 0, width, height).data
  const profile = new Float32Array(height * 4)
  const detail = new Float32Array(height * detailColumns)
  let brightness = 0
  let contrast = 0
  for (let y = 0; y < height; y++) {
    let previousGray = 0
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const gray = 0.299 * pixels[offset] + 0.587 * pixels[offset + 1] + 0.114 * pixels[offset + 2]
      brightness += gray
      if (x > 0) {
        const difference = Math.abs(gray - previousGray)
        const strength = compensateExposure
          ? difference * 200 / Math.max(80, gray, previousGray) : difference
        profile[y * 4 + Math.floor(x * 4 / width)] += strength * 4 / width
        detail[y * detailColumns + Math.floor(x * detailColumns / width)] += strength * detailColumns / width
        contrast += difference
      }
      previousGray = gray
    }
  }
  return {
    profile,
    detail,
    brightness: brightness / (width * height),
    contrast: contrast / ((width - 1) * height),
  }
}

export function analysisContext() {
  return context2d(makeCanvas(96, analysisRows), { willReadFrequently: true })
}

export function edgeContext() {
  return context2d(makeCanvas(112, 72), { willReadFrequently: true })
}

export function frameContext() {
  return context2d(makeCanvas(160, 224), { willReadFrequently: true })
}

export function sampleCameraFrame(source: CanvasImageSource, context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas
  context.drawImage(source, 0, 0, width, height)
  return context.canvas
}

export function makeSamplers() {
  return { frame: frameContext(), edges: edgeContext(), profile: analysisContext() }
}

export function inspectReceipt(
  source: CanvasImageSource,
  size: { width: number; height: number },
  frame: Frame,
  samplers: ReturnType<typeof makeSamplers>,
) {
  const small = sampleCameraFrame(source, samplers.frame)
  const edges = locatePaperEdges(small, samplers.edges)
  const crop = alignCrop(frame, size.width, size.height, edges)
  return { edges, crop, sample: small, ...analyzeFrame(small, crop, samplers.profile, size) }
}

/**
 * Establish a baseline for light paper on a dark surface. Compare averages
 * across several rows so text and folds are less likely to look like edges.
 */
export function scanPaperBands(
  video: CanvasImageSource,
  context: CanvasRenderingContext2D,
  positions: number[],
  requireBackground = false,
  log?: string[],
) {
  const { width, height } = context.canvas
  context.drawImage(video, 0, 0, width, height)
  const pixels = context.getImageData(0, 0, width, height).data

  function scanBand(center: number) {
    const columns = Array.from({ length: width }, (_, x) => {
      let total = 0
      for (let y = center - 3; y <= center + 3; y++) {
        const index = (y * width + x) * 4
        total += (pixels[index] + pixels[index + 1] + pixels[index + 2]) / 3
      }
      return total / 7
    })

    const find = (from: number, to: number, direction: 1 | -1) => {
      const gradient = (x: number) => direction * (columns[x + 1] + columns[x + 2] - columns[x - 1] - columns[x - 2]) / 2
      let best = 20
      let edge: number | null = null
      for (let x = from; x < to; x++) {
        const difference = gradient(x)
        if (difference > best) {
          best = difference
          edge = x
        }
      }
      const side = direction === 1 ? '左' : '右'
      if (edge === null) {
        log?.push(`${side} y=${center} x=${from}〜${to - 1} 上限まで探索・明暗差20超なし`)
        return null
      }
      let weight = 0
      let weightedPosition = 0
      for (let x = Math.max(2, edge - 2); x <= Math.min(width - 3, edge + 2); x++) {
        const strength = Math.max(0, gradient(x))
        weightedPosition += (x + 0.5) * strength
        weight += strength
      }
      log?.push(`${side} y=${center} x=${(weightedPosition / weight).toFixed(2)} 明暗差${best.toFixed(1)} 候補（全域${from}〜${to - 1}探索・端点${edge === from || edge === to - 1 ? '一致' : '以外'}）`)
      return weightedPosition / weight
    }

    const left = find(2, Math.floor(width * 0.4), 1)
    const right = find(Math.ceil(width * 0.6), width - 2, -1)
    if (left === null || right === null) return null
    if (requireBackground) {
      const showsPaperBoundary = (position: number, inward: number) => {
        const edge = Math.round(position)
        const luminance = (start: number, step: number) => [start, start + step, start + 2 * step]
          .map((x) => columns[x]).sort((a, b) => a - b)[1]
        const paper = luminance(edge + inward * 4, inward * 2)
        const outside = luminance(edge - inward * 4, -inward * 2)
        return paper >= 95 && outside <= paper - 26
      }
      if (!showsPaperBoundary(left, 1) || !showsPaperBoundary(right, -1)) return null
    }
    return { left: left / width, right: right / width, y: center / height }
  }
  return positions.map((position) => scanBand(Math.round(height * position)))
}

export function locatePaperEdges(video: CanvasImageSource, context: CanvasRenderingContext2D, log?: string[]) {
  const [upper, middle, lower] = scanPaperBands(video, context, [0.28, 0.5, 0.72], false, log)
  if (!upper || !middle || !lower) return null
  const left = (upper.left + lower.left) / 2
  const right = (upper.right + lower.right) / 2
  const leftShift = lower.left - upper.left
  const rightShift = lower.right - upper.right
  const tilt = (leftShift + rightShift) / 2
  const span = lower.y - upper.y
  const lineError = Math.max(Math.abs(middle.left - left), Math.abs(middle.right - right))
  const consistent = Math.abs(leftShift - rightShift) < 0.045 && lineError < 0.025
  return { center: (left + right) / 2, fraction: right - left, tilt, span, consistent,
    lineError,
    upper, lower,
    taper: (rightShift - leftShift) / ((upper.right - upper.left + lower.right - lower.left) / 2),
    left: Math.min(upper.left, middle.left, lower.left),
    right: Math.max(upper.right, middle.right, lower.right),
  }
}

export function measurePaperWidth(video: CanvasImageSource, context: CanvasRenderingContext2D) {
  const bands = scanPaperBands(video, context, [0.18, 0.28, 0.39, 0.5, 0.61, 0.72, 0.82])
    .filter((band) => band !== null)
    .filter((band) => band.left > 0.02 && band.right < 0.98)
    .map((band) => ({ y: band.y, center: (band.left + band.right) / 2, width: band.right - band.left }))
  // A printed column or a shadow can look like a paper edge in one band.
  // Use several agreeing bands spanning the height before trusting the width.
  const groups = bands.map((band) => bands.filter((candidate) =>
    Math.abs(candidate.width - band.width) <= band.width * 0.10 && Math.abs(candidate.center - band.center) < 0.07))
  groups.sort((first, second) => second.length - first.length)
  const best = groups[0]
  if (!best || best.length < 3 || best.at(-1)!.y - best[0].y < 0.20) return undefined
  const competing = groups.find((group) => group.length >= best.length - 1 && group.every((band) => !best.includes(band)))
  if (competing) return undefined
  const widths = best.map((band) => band.width).sort((a, b) => a - b)
  return (widths[Math.floor((widths.length - 1) / 2)] + widths[Math.floor(widths.length / 2)]) / 2
}

/** Keep the same crop size across segments. Move and rotate only when the full
 * crop remains inside the source and the two paper edges agree. */
export function alignCrop(
  frame: Frame,
  videoWidth: number,
  videoHeight: number,
  edges: ReturnType<typeof locatePaperEdges>,
): Crop {
  const fallback = { ...frame, rotation: 0 }
  if (!edges || edges.lineError > 0.034) return fallback
  if (edges.fraction < frame.width - 0.25 || edges.fraction > frame.width + 0.01) {
    return fallback
  }
  const rotation = Math.atan2(edges.tilt * videoWidth, edges.span * videoHeight)
  const cos = Math.cos(rotation)
  const sin = Math.abs(Math.sin(rotation))
  const halfWidth = (frame.width * videoWidth * cos + frame.height * videoHeight * sin) / (2 * videoWidth)
  const halfHeight = (frame.height * videoHeight * cos + frame.width * videoWidth * sin) / (2 * videoHeight)
  const centerY = frame.top + frame.height / 2
  if (Math.abs(rotation) > 8 * Math.PI / 180 || edges.center - halfWidth < 0
    || edges.center + halfWidth > 1 || centerY - halfHeight < 0 || centerY + halfHeight > 1) {
    return fallback
  }
  return { ...frame, left: edges.center - frame.width / 2, rotation }
}

export function captureFrame(
  video: HTMLVideoElement, crop: Crop, profile: Float32Array, detail: Float32Array,
  options: { diagnostics?: boolean; guideWidth: number; liveOutline?: PaperCorners; reviewSeam: boolean; useFullFrame: boolean },
): Shot {
  const start = performance.now()
  const { videoWidth, videoHeight } = video
  const scale = Math.min(1, 1920 / Math.max(videoWidth, videoHeight))
  const image = makeCanvas(Math.round(videoWidth * scale), Math.round(videoHeight * scale))
  context2d(image).drawImage(video, 0, 0, image.width, image.height)
  const paperFraction = measurePaperWidth(image, edgeContext())
  const paperLog = options.diagnostics ? [] as string[] : undefined
  if (options.useFullFrame) paperLog?.push('全画面指定で四辺の探索なし・全幅保持')
  return {
    image, crop, profile, detail, sourceWidth: videoWidth, sourceHeight: videoHeight,
    liveOutline: options.liveOutline,
    guideWidth: options.guideWidth * image.width,
    paperWidth: paperFraction === undefined ? undefined : paperFraction * image.width,
    reviewSeam: options.reviewSeam || paperFraction === undefined,
    paperLog,
    paperArea: options.useFullFrame ? undefined : findSegmentPaper(image, crop, paperLog),
    elapsedMs: performance.now() - start,
  }
}

export function findSegmentPaper(image: HTMLCanvasElement, crop: Crop, log?: string[]) {
  const rotationMargin = Math.abs(Math.sin(crop.rotation)) * crop.width * image.width / (2 * image.height)
  const bleed = Math.max(0, Math.min(crop.top, 1 - crop.top - crop.height) - rotationMargin) / crop.height
  const expanded = { ...crop, top: crop.top - bleed * crop.height, height: crop.height * (1 + 2 * bleed) }
  const sample = makeCanvas(120, 160)
  const ctx = context2d(sample, { willReadFrequently: true })
  drawCrop(ctx, image, image.width, image.height, expanded, sample.width, sample.height)
  log?.push('左右 112×72 px・3帯')
  const edges = locatePaperEdges(sample, edgeContext(), log)
  const { data } = ctx.getImageData(0, 0, sample.width, sample.height)
  const boundary = (fromTop: boolean) => {
    const bands = [26, 40, 54, 68, 82].map((left) => Array.from({ length: sample.height }, (_, index) => {
      const y = fromTop ? index : sample.height - 1 - index
      const pixels = Array.from({ length: 12 }, (_, column) => {
        const offset = (y * sample.width + left + column) * 4
        return (data[offset] + data[offset + 1] + data[offset + 2]) / 3
      })
      // Bright paper can still be visible around printed strokes in each band.
      return pixels.sort((a, b) => a - b)[9]
    }))
    const side = fromTop ? '上' : '下'
    log?.push(`${side} 120×160 px・外端から4〜55行・明暗差＝紙基準−外側4行の最大値`)
    const transitions = bands.map((band, index) => {
      const paper = band.slice(52, 108).sort((a, b) => a - b)[38]
      const outside = band.slice(0, 4)
      const reason = paper < 100 ? '紙基準100未満' : outside.some((value) => value > paper - 43) ? '明暗差43未満' : ''
      const position = reason ? -1 : band.findIndex((value, y) => y >= 4 && y < 56 && value >= paper - 28
        && band.slice(y, y + 7).filter((item) => item >= paper - 33).length >= 6
        && band.slice(0, y).filter((item) => item >= paper - 31).length <= 1)
      const status = reason || (position < 0 ? '遷移条件不成立' : '採用候補')
      log?.push(`${side}帯${index + 1} 位置${position < 0 ? 'なし' : position} 明暗差${(paper - Math.max(...outside)).toFixed(1)} ${status}・上限${reason ? '未探索' : position < 0 || position === 55 ? '到達' : '未到達'}`)
      return position
    })
    // A band that may already show paper prevents cropping along that edge.
    const missing = transitions.some((position) => position < 0)
    if (missing || Math.max(...transitions) - Math.min(...transitions) > 7) {
      log?.push(`${side}端 不採用（${missing ? '5帯未成立' : '位置差7行超'}）`)
      return 0
    }
    const inset = Math.max(0, Math.min(...transitions) - 4)
    log?.push(`${side}端 採用・余白保護後${inset}行`)
    return inset / sample.height
  }
  const reliableSides = edges?.consistent && Math.abs(edges.tilt) < 0.025
  log?.push(!edges ? '左右端 不採用（3帯の左右候補不足）・全幅保持'
    : `左右端 ${edges.left.toFixed(4)}〜${edges.right.toFixed(4)} 傾き${edges.tilt.toFixed(4)} 誤差${edges.lineError.toFixed(4)} ${reliableSides ? '採用' : !edges.consistent ? '不採用（左右のずれまたは直線誤差）・全幅保持' : '不採用（傾き）・全幅保持'}`)
  return {
    left: reliableSides ? Math.max(0, edges.left - 0.035) : 0,
    right: reliableSides ? Math.min(1, edges.right + 0.035) : 1,
    top: boundary(true) * (1 + 2 * bleed) - bleed,
    bottom: (1 - boundary(false)) * (1 + 2 * bleed) - bleed,
    bleed,
  }
}

function cropSize(shot: Shot) {
  return { width: shot.image.width * shot.crop.width, height: shot.image.height * shot.crop.height }
}

function drawCrop(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  imageWidth: number,
  imageHeight: number,
  crop: Crop,
  width: number,
  height: number,
) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, width, height)
  ctx.clip()
  ctx.translate(width / 2, height / 2)
  ctx.scale(width / (imageWidth * crop.width), height / (imageHeight * crop.height))
  ctx.rotate(crop.rotation)
  ctx.drawImage(image, -imageWidth * (crop.left + crop.width / 2), -imageHeight * (crop.top + crop.height / 2),
    imageWidth, imageHeight)
  ctx.restore()
}

export const minManualOverlap = 0.10
export const maxManualOverlap = 0.45
const previewWidth = 360
type Pose = { x: number; scale: number; rotation: number; pivot?: number }
export type SeamAdjustment = Pose & { fraction: number; cut?: number }
export const neutralPose: Pose = { x: 0, scale: 1, rotation: 0 }

export function changesPose(pose: Pose | undefined) {
  return Boolean(pose && (pose.x !== 0 || pose.scale !== 1 || pose.rotation !== 0))
}

export function initialSeamAdjustment(previous: Shot, current: Shot, fraction: number): SeamAdjustment {
  const previousHeight = segmentSize(previous, 1).height
  const currentHeight = segmentSize(current, 1).height
  const sharedHeight = Math.min(previousHeight, currentHeight)
  return { ...neutralPose, fraction, pivot: Math.min(fraction / 2, minManualOverlap * 0.8) * sharedHeight / currentHeight }
}

/** Preserve the placement relative to the preceding image's bottom center. */
export function rebaseSeamAdjustment(previous: Shot, current: Shot, adjustment: SeamAdjustment, from: Pose, to: Pose) {
  if (from.x === to.x && from.scale === to.scale && from.rotation === to.rotation && from.pivot === to.pivot) return adjustment
  const previousHeight = segmentSize(previous, 1).height
  const currentHeight = segmentSize(current, 1).height
  const sharedHeight = Math.min(previousHeight, currentHeight)
  const currentPivot = (adjustment.pivot ?? 0) * currentHeight
  const bottomX = (pose: Pose) => pose.x - (1 - (pose.pivot ?? 0)) * previousHeight * pose.scale * Math.sin(pose.rotation)
  const x = adjustment.x - bottomX(from)
  const y = currentPivot - adjustment.fraction * sharedHeight
  const scale = to.scale / from.scale
  const angle = to.rotation - from.rotation
  const cos = Math.cos(angle) * scale, sin = Math.sin(angle) * scale
  return {
    ...adjustment,
    x: bottomX(to) + x * cos - y * sin,
    fraction: (currentPivot - (x * sin + y * cos)) / sharedHeight,
    scale: adjustment.scale * scale,
    rotation: adjustment.rotation + angle,
  }
}

export function segmentSourceWidth(shot: Shot) {
  // Both axes use the same paper-based factor. If the edges are uncertain,
  // fall back to the captured guide width, even for a full-frame crop.
  return shot.paperWidth ? shot.paperWidth / 0.9 : shot.guideWidth ?? cropSize(shot).width
}

function segmentSize(shot: Shot, width: number) {
  const source = cropSize(shot)
  const factor = width / segmentSourceWidth(shot)
  return { width: source.width * factor, height: source.height * factor }
}

export function overlapPreview(shot: Shot) {
  const crop = cropSize(shot)
  const fullHeight = previewWidth * crop.height / crop.width
  const canvas = makeCanvas(previewWidth, Math.max(1, Math.ceil(fullHeight * 0.60)))
  const ctx = context2d(canvas)
  ctx.translate(0, canvas.height - fullHeight)
  drawCrop(ctx, shot.image, shot.image.width, shot.image.height, shot.crop, previewWidth, fullHeight)
  return { src: canvas.toDataURL('image/jpeg', 0.72), sourceWidth: crop.width }
}

type SegmentSize = ReturnType<typeof segmentSize>

function drawSegment(ctx: CanvasRenderingContext2D, shot: Shot, viewWidth: number, size: SegmentSize, pose: Pose, top: number, area?: Shot['paperArea']) {
  ctx.save()
  const { width, height } = size
  const pivot = (pose.pivot ?? 0) * height
  ctx.translate(viewWidth / 2 + pose.x * viewWidth, top + pivot)
  ctx.rotate(pose.rotation)
  ctx.scale(pose.scale, pose.scale)
  ctx.translate(-width / 2, -pivot)
  if (area) {
    ctx.beginPath()
    ctx.rect(area.left * width, area.top * height, (area.right - area.left) * width, (area.bottom - area.top) * height)
    ctx.clip()
    ctx.translate(0, -area.bleed * height)
    const crop = { ...shot.crop, top: shot.crop.top - area.bleed * shot.crop.height, height: shot.crop.height * (1 + 2 * area.bleed) }
    drawCrop(ctx, shot.image, shot.image.width, shot.image.height, crop, width, height * (1 + 2 * area.bleed))
  } else {
    drawCrop(ctx, shot.image, shot.image.width, shot.image.height, shot.crop, width, height)
  }
  ctx.restore()
}

function segmentCenterBottom(height: number, pose: Pose) {
  const pivot = (pose.pivot ?? 0) * height
  return pivot + (height - pivot) * pose.scale * Math.cos(pose.rotation)
}

export function compareOverlap(previous: Shot, current: Shot, previousPose: Pose) {
  const previousSize = segmentSize(previous, previewWidth)
  const currentSize = segmentSize(current, previewWidth)
  const sharedHeight = Math.min(previousSize.height, currentSize.height)
  const height = Math.max(1, Math.round(sharedHeight * maxManualOverlap))
  const fixed = makeCanvas(previewWidth, height)
  drawSegment(context2d(fixed), previous, previewWidth, previousSize, previousPose, height - segmentCenterBottom(previousSize.height, previousPose))
  const moving = makeCanvas(Math.ceil(Math.max(previewWidth, currentSize.width)), Math.ceil(currentSize.height))
  const context = context2d(moving)
  context.translate((moving.width - previewWidth) / 2, 0)
  drawSegment(context, current, previewWidth, currentSize, neutralPose, 0)
  return { fixed, moving, sharedHeight, currentHeight: currentSize.height, currentSize }
}

export function printImage(shot: Shot): PrintImage {
  const size = cropSize(shot)
  const factor = Math.min(216 / size.width, 384 / size.height)
  const width = Math.round(size.width * factor), height = Math.round(size.height * factor)
  const ctx = context2d(makeCanvas(width, height))
  ctx.imageSmoothingQuality = 'high'
  drawCrop(ctx, shot.image, shot.image.width, shot.image.height, shot.crop, width, height)
  const rgba = ctx.getImageData(0, 0, width, height).data
  const pixels = new Uint8Array(width * height)
  for (let i = 0; i < pixels.length; i++) pixels[i] = rgba[4 * i + 1]
  const fine = context2d(makeCanvas(width * 2, height * 2))
  fine.imageSmoothingQuality = 'high'
  drawCrop(fine, shot.image, shot.image.width, shot.image.height, shot.crop, width * 2, height * 2)
  const data = fine.getImageData(0, 0, width * 2, height * 2).data
  const detail = new Uint8Array(width * height * 4)
  for (let i = 0; i < detail.length; i++) detail[i] = data[4 * i + 1]
  return { pixels, width, height, detail }
}

// Convert the reduced-image similarity to the same pivot and units used by
// the manual editor. Each crop has its own paper-based drawing scale.
export function printPlacement(previous: Shot, current: Shot, first: PrintImage, second: PrintImage,
  model: Similarity) {
  const before = segmentSize(previous, 1), after = segmentSize(current, 1)
  const shared = Math.min(before.height, after.height)
  const unit = before.width / first.width
  const base = initialSeamAdjustment(previous, current, 0.25)
  const pivot = base.pivot! * after.height
  const u = (second.width - 1) / 2, v = base.pivot! * second.height - 0.5
  const { a, b, tx, ty } = model
  const scale = Math.hypot(a, b) * unit * second.width / after.width
  const rotation = Math.atan2(b, a)
  const x = (a * u - b * v + tx - (first.width - 1) / 2) * unit
  const fraction = (before.height + pivot - (b * u + a * v + ty + 0.5) * unit) / shared
  return { ...base, x, scale, rotation, fraction }
}

// Check horizontal stroke contrast across the registered band, including
// pixels that did not vote for the transform. A few repeated glyphs can
// otherwise agree on the wrong line even after local refinement.
export function strokeCorrelation(first: Shot, second: Shot, placement: SeamAdjustment) {
  const width = 360
  const before = segmentSize(first, width), after = segmentSize(second, width)
  const overlap = Math.min(before.height, after.height) * placement.fraction
  const height = Math.max(1, Math.ceil(overlap))
  function band(shot: Shot, size: SegmentSize, pose: Pose, top: number) {
    const ctx = context2d(makeCanvas(width, height))
    drawSegment(ctx, shot, width, size, pose, top)
    return ctx.getImageData(0, 0, width, height).data
  }
  const a = band(first, before, neutralPose, overlap - before.height)
  const b = band(second, after, placement, 0)
  let aa = 0, bb = 0, ab = 0
  for (let y = Math.ceil(height * 0.2); y < height * 0.8; y++) {
    for (let x = 55; x < width - 55; x++) {
      const i = 4 * (y * width + x) + 1
      const u = a[i] - a[i + 12], v = b[i] - b[i + 12]
      aa += u * u
      bb += v * v
      ab += u * v
    }
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0
}

// Locate a low-ink row in the actual aligned images, including any earlier
// rotations. Use both sides of the seam to avoid cutting through a glyph.
export function printCut(previous: Shot, current: Shot, pose: Pose, adjustment: SeamAdjustment) {
  const width = 320
  const before = segmentSize(previous, width), after = segmentSize(current, width)
  const overlap = Math.min(before.height, after.height) * adjustment.fraction
  const height = Math.max(1, Math.ceil(overlap))
  const ink = new Float32Array(height)
  for (const [shot, size, transform, top] of [
    [previous, before, pose, overlap - segmentCenterBottom(before.height, pose)],
    [current, after, adjustment, 0],
  ] as const) {
    const ctx = context2d(makeCanvas(width, height))
    ctx.imageSmoothingQuality = 'high'
    drawSegment(ctx, shot, width, size, transform, top)
    const data = ctx.getImageData(0, 0, width, height).data
    for (let y = 0; y < height; y++) {
      for (let x = 12; x < width - 12; x++) {
        const i = (y * width + x) * 4 + 1
        ink[y] += Math.abs(data[i] - data[i - 4])
      }
    }
  }
  let best = Infinity, cut = 0.5
  for (let y = Math.ceil(height * 0.3); y < height * 0.7; y++) {
    const value = ink[y - 1] + ink[y] + ink[y + 1] + Math.abs(y - height / 2)
    if (value < best) { best = value; cut = y / height }
  }
  return cut
}

export function compareSegments(previous: Shot, current: Shot) {
  if (!previous.paperWidth || !current.paperWidth) {
    const fallback = findOverlap(previous.profile, current.profile, { previous: previous.detail, current: current.detail })
    return { ...fallback, confident: false }
  }
  const context = analysisContext()
  const width = context.canvas.width
  const first = segmentSize(previous, width)
  const second = segmentSize(current, width)
  const sharedHeight = Math.min(first.height, second.height)
  function read(shot: Shot, size: SegmentSize, top: number, compensate = false) {
    context.clearRect(0, 0, width, analysisRows)
    context.save()
    if (compensate || previous.rectified || current.rectified) {
      // Paper coordinates set the horizontal alignment. Score the print away
      // from the long, high-contrast outer edges of the paper.
      context.translate(-width * 0.125, 0)
      context.scale(1.25, analysisRows / sharedHeight)
    } else context.scale(1, analysisRows / sharedHeight)
    drawSegment(context, shot, width, size, neutralPose, top)
    context.restore()
    return analyzePixels(context, compensate)
  }
  const bottom = read(previous, first, sharedHeight - first.height)
  const top = read(current, second, 0)
  const match = findOverlap(bottom.profile, top.profile, { previous: bottom.detail, current: top.detail })
  if (match.confident || previous.reviewSeam || current.reviewSeam) return match
  return confirmCompensatedOverlap(match, read(previous, first, sharedHeight - first.height, true), read(current, second, 0, true))
}

export function previewJoin(current: Shot, strips: ReturnType<typeof compareOverlap>, adjustment: SeamAdjustment) {
  const { width, height } = strips.fixed
  const overlap = strips.sharedHeight * adjustment.fraction
  const nextTop = height - overlap
  const cut = Math.round(nextTop + overlap * (adjustment.cut ?? 0.5))
  const canvas = makeCanvas(width, Math.max(cut + 1, Math.ceil(nextTop + strips.currentHeight)))
  const ctx = context2d(canvas)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, canvas.height)
  ctx.drawImage(strips.fixed, 0, 0, width, cut, 0, 0, width, cut)
  ctx.beginPath()
  ctx.rect(0, cut, width, canvas.height - cut)
  ctx.clip()
  drawSegment(ctx, current, width, strips.currentSize, adjustment, nextTop)
  return canvas
}

function segmentBounds(viewWidth: number, size: SegmentSize, pose: Pose, area?: Shot['paperArea']) {
  const { width, height } = size
  const cos = Math.cos(pose.rotation) * pose.scale
  const sin = Math.sin(pose.rotation) * pose.scale
  const pivot = (pose.pivot ?? 0) * height
  const left = ((area?.left ?? 0) - 0.5) * width
  const right = ((area?.right ?? 1) - 0.5) * width
  const top = (area?.top ?? 0) * height
  const bottom = (area?.bottom ?? 1) * height
  const corners = [[left, top], [right, top], [left, bottom], [right, bottom]]
  const x = corners.map(([left, top]) => viewWidth / 2 + pose.x * viewWidth + left * cos - (top - pivot) * sin)
  const y = corners.map(([left, top]) => pivot + left * sin + (top - pivot) * cos)
  return { left: Math.min(...x), right: Math.max(...x), top: Math.min(...y), bottom: Math.max(...y) }
}

export type StitchPlan = {
  outline?: () => { samples: import('./straighten').Outline[]; count: number }
  diagnostics?: string[]
  width: number
  height: number
  draw: (ctx: CanvasRenderingContext2D) => void
}

function stitchPlan(shots: Shot[], overlaps: (number | SeamAdjustment)[], width: number): StitchPlan {
  const sizes = shots.map((shot) => segmentSize(shot, width))
  const poses = [neutralPose, ...overlaps.map((value) => typeof value === 'number' ? neutralPose : value)]
  const tops = [0]
  const seams = overlaps.map((value, index) => {
    const fraction = typeof value === 'number' ? value : value.fraction
    const overlap = Math.round(Math.min(sizes[index].height, sizes[index + 1].height) * fraction)
    const cut = typeof value === 'number' ? 0.5 : (value.cut ?? 0.5)
    const nextTop = tops[index] + segmentCenterBottom(sizes[index].height, poses[index]) - overlap
    tops.push(nextTop)
    return Math.round(nextTop + overlap * cut)
  })
  // Keep complete overlap bands until a seam is chosen. Remove only the outer
  // background of the assembled image and leave doubtful side edges intact.
  const areas = shots.map((shot, index) => shot.paperArea && ({
    ...shot.paperArea,
    top: index === 0 ? shot.paperArea.top : -shot.paperArea.bleed,
    bottom: index === shots.length - 1 ? shot.paperArea.bottom : 1 + shot.paperArea.bleed,
  }))
  const bounds = sizes.map((size, index) => segmentBounds(width, size, poses[index], areas[index]))
  const left = Math.floor(Math.min(...bounds.map((b) => b.left)))
  const right = Math.ceil(Math.max(...bounds.map((b) => b.right)))
  const top = Math.floor(bounds[0].top)
  const bottom = Math.ceil(tops.at(-1)! + bounds.at(-1)!.bottom)
  if (right - left > 1400) {
    // Keep the confirmed relative scale and the whole paper when a rotated or
    // enlarged segment is wider than the output canvas.
    return stitchPlan(shots, overlaps, width * 1398 / (right - left))
  }
  if (right <= left || bottom <= top) throw new Error('合成範囲を確認してください。')
  const diagnostics = shots.some(shot => shot.paperLog) ? shots.map((shot, i) => {
    const area = areas[i] ?? { left: 0, right: 1, top: 0, bottom: 1 }
    const b = bounds[i]
    const source = cropSize(shot)
    const range = (a: number, b: number) => `${a.toFixed(1)}〜${b.toFixed(1)}`
    const full = area.left === 0 && area.right === 1
    return `区間 ${i + 1} 合成前 枠幅${source.width.toFixed(1)} px・枠原点 x${range(area.left * source.width, area.right * source.width)} y${range(area.top * source.height, area.bottom * source.height)}`
      + `・${full ? shot.rectified ? '投影枠の全幅' : '全幅保持' : '左右枠を適用'}・整列前幅${sizes[i].width.toFixed(1)} px`
      + `／合成後 外接幅${(b.right - b.left).toFixed(1)} px x${range(b.left - left, b.right - left)} y${range(tops[i] + b.top - top, tops[i] + b.bottom - top)}・継ぎ目クリップ y${range((seams[i - 1] ?? top) - top, (seams[i] ?? bottom) - top)}`
  }) : undefined
  // Lazy metadata only. Project source paper edges through the same crop,
  // rotation, scale, pivot and seam clips used by drawSegment.
  function outline() {
    const context = context2d(makeCanvas(384, 320), { willReadFrequently: true })
    const samples = shots.flatMap((shot, i) => {
      const { crop, image } = shot
      const size = sizes[i], pose = poses[i]
      const pivot = (pose.pivot ?? 0) * size.height
      const matrix = new DOMMatrix()
        .translate(width / 2 + pose.x * width - left, tops[i] + pivot - top)
        .rotate(pose.rotation * 180 / Math.PI).scale(pose.scale)
        .translate(0, size.height / 2 - pivot)
        .scale(size.width / (image.width * crop.width), size.height / (image.height * crop.height))
        .rotate(crop.rotation * 180 / Math.PI)
        .translate(-image.width * (crop.left + crop.width / 2), -image.height * (crop.top + crop.height / 2))
      // Accepted pre-stitch sides already include a safety margin. Reject
      // bands that disagree with those bounds (or the rectified paper frame).
      const area = shot.paperArea
      const trusted = area && (shot.rectified || (area.left > 0 && area.right < 1))
      const rows = Array.from({ length: 23 }, (_, j) => 0.06 + j * 0.04)
      return scanPaperBands(image, context, rows, true).flatMap(band => {
        if (!band || band.right - band.left < 0.24) return []
        const project = (x: number) => matrix.transformPoint({ x: x * image.width, y: band.y * image.height })
        const a = project(band.left), b = project(band.right)
        if (trusted) {
          const inCrop = (x: number) => 0.5 + ((x - crop.left - crop.width / 2) * image.width * Math.cos(crop.rotation)
            - (band.y - crop.top - crop.height / 2) * image.height * Math.sin(crop.rotation)) / (image.width * crop.width)
          if (Math.abs(inCrop(band.left) - area.left) > 0.09 ||
              Math.abs(inCrop(band.right) - area.right) > 0.09) return []
        }
        if (Math.min(a.y, b.y) < (seams[i - 1] ?? top) - top ||
            Math.max(a.y, b.y) >= (seams[i] ?? bottom) - top) return []
        return [{ segment: i, left: a.x, right: b.x, y: (a.y + b.y) / 2 }]
      })
    })
    return { samples, count: shots.length }
  }
  return { diagnostics, outline, width: right - left, height: bottom - top, draw(ctx) {
    for (const [index, shot] of shots.entries()) {
      const start = seams[index - 1] ?? top
      const end = seams[index] ?? bottom
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, start - top, right - left, end - start)
      ctx.clip()
      ctx.translate(-left, -top)
      drawSegment(ctx, shot, width, sizes[index], poses[index], tops[index], areas[index])
      ctx.restore()
    }
  } }
}

function whiteCanvas(width: number, height: number) {
  const canvas = makeCanvas(width, height)
  const ctx = context2d(canvas)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  return { canvas, ctx }
}

export function* renderStitchPages(plan: StitchPlan, relative: ReceiptEdit | null) {
  const edit = relative ? scaleReceiptEdit(relative, plan.width, plan.height) : initialReceiptEdit(plan)
  const { rect } = edit
  const width = Math.max(1, Math.round(rect.right - rect.left))
  const height = Math.max(1, Math.round(rect.bottom - rect.top))
  const pageLimit = Math.min(4096, Math.floor(maxResultPixels / width))
  for (let y = 0; y < height; y += pageLimit) {
    const { canvas, ctx } = whiteCanvas(width, Math.min(pageLimit, height - y))
    ctx.translate(0, -y)
    applyReceiptEdit(ctx, plan, edit)
    plan.draw(ctx)
    yield canvas
  }
}

export function createResult(shots: Shot[], overlaps: (number | SeamAdjustment)[]) {
  if (shots.length < 2 || overlaps.length !== shots.length - 1) {
    throw new Error('撮影済みの区間と継ぎ目を確認してください。')
  }
  const started = performance.now()
  const width = Math.min(1400, ...shots.map((shot) => Math.round(segmentSourceWidth(shot))))
  const plan = stitchPlan(shots, overlaps, width)
  return previewPlan(plan, started)
}

export function previewPlan(plan: StitchPlan, started = performance.now()) {
  const scale = Math.min(1, maxResultHeight / Math.max(plan.width, plan.height), Math.sqrt(maxResultPixels / (plan.width * plan.height)))
  const { canvas, ctx } = whiteCanvas(Math.max(1, Math.floor(plan.width * scale)), Math.max(1, Math.floor(plan.height * scale)))
  ctx.scale(canvas.width / plan.width, canvas.height / plan.height)
  plan.draw(ctx)
  return {
    canvas, plan, milliseconds: performance.now() - started,
    outputSize: { width: plan.width, height: plan.height },
    renderPages: scale < 1 ? (edit: ReceiptEdit | null) => renderStitchPages(plan, edit) : undefined,
  }
}
