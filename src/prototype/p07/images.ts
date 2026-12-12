import { analysisRows, detailColumns } from './overlap'

export const maxSegments = 6
const maxResultPixels = 10_000_000
const maxResultHeight = 8192

export type Frame = { left: number; top: number; width: number; height: number }
export type Crop = Frame & { rotation: number }
type CaptureCrop = Crop & { alignment: 'checked' | 'edges' | 'width' | 'bounds' }
export type Shot = {
  image: HTMLCanvasElement
  crop: CaptureCrop
  profile: Float32Array
  detail: Float32Array
  sourceWidth: number
  sourceHeight: number
  elapsedMs: number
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
        profile[y * 4 + Math.floor(x * 4 / width)] += difference * 4 / width
        detail[y * detailColumns + Math.floor(x * detailColumns / width)] += difference * detailColumns / width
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
  return { edges, crop, ...analyzeFrame(small, crop, samplers.profile, size) }
}

/**
 * Establish a baseline for light paper on a dark surface. Compare averages
 * across several rows so text and folds are less likely to look like edges.
 */
export function locatePaperEdges(
  video: CanvasImageSource,
  context: CanvasRenderingContext2D,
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
      if (edge === null) return null
      let weight = 0
      let weightedPosition = 0
      for (let x = Math.max(2, edge - 2); x <= Math.min(width - 3, edge + 2); x++) {
        const strength = Math.max(0, gradient(x))
        weightedPosition += (x + 0.5) * strength
        weight += strength
      }
      return weightedPosition / weight
    }

    const left = find(2, Math.floor(width * 0.4), 1)
    const right = find(Math.ceil(width * 0.6), width - 2, -1)
    if (left === null || right === null) return null
    return { left: left / width, right: right / width }
  }

  const upperRow = Math.round(height * 0.28)
  const lowerRow = Math.round(height * 0.72)
  const upper = scanBand(upperRow)
  const middle = scanBand(Math.round(height / 2))
  const lower = scanBand(lowerRow)
  if (!upper || !middle || !lower) return null
  const left = (upper.left + lower.left) / 2
  const right = (upper.right + lower.right) / 2
  const leftShift = lower.left - upper.left
  const rightShift = lower.right - upper.right
  const tilt = (leftShift + rightShift) / 2
  const span = (lowerRow - upperRow) / height
  const consistent = Math.abs(leftShift - rightShift) < 0.045
    && Math.abs(middle.left - left) < 0.025 && Math.abs(middle.right - right) < 0.025
  return { center: (left + right) / 2, fraction: right - left, tilt, span, consistent }
}

/** Keep the same crop size across segments. Move and rotate only when the full
 * crop remains inside the source and the two paper edges agree. */
export function alignCrop(
  frame: Frame,
  videoWidth: number,
  videoHeight: number,
  edges: ReturnType<typeof locatePaperEdges>,
): CaptureCrop {
  const fallback = { ...frame, rotation: 0 }
  if (!edges?.consistent) return { ...fallback, alignment: 'edges' }
  if (edges.fraction < frame.width - 0.17 || edges.fraction > frame.width + 0.01) {
    return { ...fallback, alignment: 'width' }
  }
  const rotation = Math.atan2(edges.tilt * videoWidth, edges.span * videoHeight)
  const cos = Math.cos(rotation)
  const sin = Math.abs(Math.sin(rotation))
  const halfWidth = (frame.width * videoWidth * cos + frame.height * videoHeight * sin) / (2 * videoWidth)
  const halfHeight = (frame.height * videoHeight * cos + frame.width * videoWidth * sin) / (2 * videoHeight)
  const centerY = frame.top + frame.height / 2
  if (Math.abs(rotation) > 6 * Math.PI / 180 || edges.center - halfWidth < 0
    || edges.center + halfWidth > 1 || centerY - halfHeight < 0 || centerY + halfHeight > 1) {
    return { ...fallback, alignment: 'bounds' }
  }
  return { ...frame, left: edges.center - frame.width / 2, rotation, alignment: 'checked' }
}

export function captureFrame(video: HTMLVideoElement, crop: CaptureCrop, profile: Float32Array, detail: Float32Array): Shot {
  const start = performance.now()
  const { videoWidth, videoHeight } = video
  const scale = Math.min(1, 1920 / Math.max(videoWidth, videoHeight))
  const image = makeCanvas(Math.round(videoWidth * scale), Math.round(videoHeight * scale))
  context2d(image).drawImage(video, 0, 0, image.width, image.height)
  return {
    image, crop, profile, detail, sourceWidth: videoWidth, sourceHeight: videoHeight,
    elapsedMs: performance.now() - start,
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

export const maxManualOverlap = 0.45
const previewWidth = 360
export type SeamAdjustment = { fraction: number; x: number; scale: number; rotation: number }
export const neutralPose = { x: 0, scale: 1, rotation: 0 }
type Pose = typeof neutralPose

export function changesPose(pose: Pose | undefined) {
  return Boolean(pose && (pose.x !== 0 || pose.scale !== 1 || pose.rotation !== 0))
}

function previewHeight(shot: Shot) {
  const source = cropSize(shot)
  return previewWidth * source.height / source.width
}

function overlapStrip(shot: Shot, height: number, side: 'top' | 'bottom') {
  const preview = makeCanvas(previewWidth, height)
  const ctx = context2d(preview)
  const fullHeight = previewHeight(shot)
  ctx.translate(0, side === 'top' ? 0 : height - fullHeight)
  drawCrop(ctx, shot.image, shot.image.width, shot.image.height, shot.crop, previewWidth, fullHeight)
  return preview
}

export function overlapPreview(shot: Shot, fraction: number) {
  const height = Math.max(1, Math.round(previewHeight(shot) * fraction))
  return overlapStrip(shot, height, 'bottom').toDataURL('image/jpeg', 0.72)
}

function drawSegment(ctx: CanvasRenderingContext2D, shot: Shot, width: number, height: number, pose: Pose, top: number) {
  ctx.save()
  ctx.translate(width / 2 + pose.x * width, top)
  ctx.rotate(pose.rotation)
  ctx.scale(pose.scale, pose.scale)
  ctx.translate(-width / 2, 0)
  drawCrop(ctx, shot.image, shot.image.width, shot.image.height, shot.crop, width, height)
  ctx.restore()
}

export function compareOverlap(previous: Shot, current: Shot, previousPose: Pose) {
  const previousHeight = previewHeight(previous)
  const currentHeight = previewHeight(current)
  const sharedHeight = Math.min(previousHeight, currentHeight)
  const height = Math.max(1, Math.round(sharedHeight * maxManualOverlap))
  const fixed = makeCanvas(previewWidth, height)
  drawSegment(context2d(fixed), previous, previewWidth, previousHeight, previousPose, height - previousHeight * previousPose.scale)
  const moving = makeCanvas(previewWidth, Math.ceil(currentHeight))
  drawSegment(context2d(moving), current, previewWidth, currentHeight, neutralPose, 0)
  return { fixed, moving, sharedHeight, currentHeight }
}

export function previewJoin(current: Shot, strips: ReturnType<typeof compareOverlap>, adjustment: SeamAdjustment) {
  const { width, height } = strips.fixed
  const cut = Math.round(height - strips.sharedHeight * adjustment.fraction / 2)
  const canvas = makeCanvas(width, cut * 2)
  const ctx = context2d(canvas)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, canvas.height)
  ctx.drawImage(strips.fixed, 0, 0, width, cut, 0, 0, width, cut)
  ctx.beginPath()
  ctx.rect(0, cut, width, cut)
  ctx.clip()
  drawSegment(ctx, current, width, strips.currentHeight, adjustment, height - strips.sharedHeight * adjustment.fraction)
  return canvas
}

export type Correction = { crop: boolean; degrees: number; contrast: boolean }

function segmentBounds(width: number, height: number, pose: Pose) {
  const cos = Math.cos(pose.rotation) * pose.scale
  const sin = Math.sin(pose.rotation) * pose.scale
  const corners = [[-width / 2, 0], [width / 2, 0], [-width / 2, height], [width / 2, height]]
  const x = corners.map(([left, top]) => width / 2 + pose.x * width + left * cos - top * sin)
  const y = corners.map(([left, top]) => left * sin + top * cos)
  return { left: Math.min(...x), right: Math.max(...x), top: Math.min(...y), bottom: Math.max(...y) }
}

function stitchResult(shots: Shot[], overlaps: (number | SeamAdjustment)[], width: number, heights: number[], contrast: boolean) {
  const poses = [neutralPose, ...overlaps.map((value) => typeof value === 'number' ? neutralPose : value)]
  const tops = [0]
  const seams = overlaps.map((value, index) => {
    const fraction = typeof value === 'number' ? value : value.fraction
    const trim = Math.round(Math.min(heights[index], heights[index + 1]) * fraction / 2)
    const nextTop = tops[index] + heights[index] * poses[index].scale - trim * 2
    tops.push(nextTop)
    return Math.round(nextTop + trim)
  })
  const bounds = heights.map((height, index) => segmentBounds(width, height, poses[index]))
  const left = Math.floor(Math.min(...bounds.map((b) => b.left)))
  const right = Math.ceil(Math.max(...bounds.map((b) => b.right)))
  const top = Math.floor(bounds[0].top)
  const bottom = Math.ceil(tops.at(-1)! + bounds.at(-1)!.bottom)
  if (right - left > 1400 || bottom - top > maxResultHeight || (right - left) * (bottom - top) > maxResultPixels) {
    throw new Error('合成画像が試作の上限を超えました。区間を個別に確認してください。')
  }
  const canvas = makeCanvas(right - left, bottom - top)
  const ctx = context2d(canvas)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.filter = contrast ? 'grayscale(1) contrast(1.25)' : 'none'
  for (const [index, shot] of shots.entries()) {
    const start = seams[index - 1] ?? top
    const end = seams[index] ?? bottom
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, start - top, canvas.width, end - start)
    ctx.clip()
    ctx.translate(-left, -top)
    drawSegment(ctx, shot, width, heights[index], poses[index], tops[index])
    ctx.restore()
  }
  return canvas
}

export function createResult(shots: Shot[], overlaps: (number | SeamAdjustment)[], correction: Correction) {
  if (!shots.length || overlaps.length !== shots.length - 1) {
    throw new Error('撮影済みの区間と継ぎ目を確認してください。')
  }
  const started = performance.now()
  const crop = correction.crop || shots.length > 1
  const sources = shots.map((shot) => crop ? cropSize(shot) : shot.image)
  const width = Math.min(1400, ...sources.map((source) => Math.round(source.width)))
  const heights = sources.map((source) => Math.round(source.height * width / source.width))
  if (shots.length > 1 && Math.max(...heights) / Math.min(...heights) > 1.12) {
    throw new Error('区間の縦横比が変わりました。同じ持ち方で対象区間を撮り直してください。')
  }

  if (shots.length > 1) {
    const canvas = stitchResult(shots, overlaps, width, heights, correction.contrast)
    return { canvas, milliseconds: performance.now() - started }
  }
  const height = heights[0]
  if (height > maxResultHeight || width * height > maxResultPixels) {
    throw new Error('合成画像が試作の上限を超えました。区間を個別に確認してください。')
  }

  const canvas = makeCanvas(width, height)
  const ctx = context2d(canvas)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.filter = correction.contrast ? 'grayscale(1) contrast(1.25)' : 'none'
  for (const shot of shots) {
    const shotCrop = crop ? shot.crop : { left: 0, top: 0, width: 1, height: 1, rotation: 0 }

    // Rotation is for the short-receipt comparison. Keeping its full bounding
    // box means the captured text stays available at all tested angles.
    if (shots.length === 1 && correction.degrees !== 0) {
      const radians = correction.degrees * Math.PI / 180
      const rotated = makeCanvas(
        Math.ceil(width * Math.abs(Math.cos(radians)) + height * Math.abs(Math.sin(radians))),
        Math.ceil(height * Math.abs(Math.cos(radians)) + width * Math.abs(Math.sin(radians))),
      )
      const rotation = context2d(rotated)
      rotation.fillStyle = '#fff'
      rotation.fillRect(0, 0, rotated.width, rotated.height)
      rotation.filter = ctx.filter
      rotation.translate(rotated.width / 2, rotated.height / 2)
      rotation.rotate(radians)
      rotation.translate(-width / 2, -height / 2)
      drawCrop(rotation, shot.image, shot.image.width, shot.image.height, shotCrop, width, height)
      return { canvas: rotated, milliseconds: performance.now() - started }
    }

    drawCrop(ctx, shot.image, shot.image.width, shot.image.height, shotCrop, width, height)
  }
  return { canvas, milliseconds: performance.now() - started }
}
