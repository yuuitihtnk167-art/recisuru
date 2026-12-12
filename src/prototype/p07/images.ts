import { analysisRows } from './overlap'

export const maxSegments = 6
const maxResultPixels = 10_000_000
const maxResultHeight = 8192

export type Frame = { left: number; top: number; width: number; height: number }
export type Shot = {
  image: HTMLCanvasElement
  frame: Frame
  profile: Float32Array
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
  video: HTMLVideoElement,
  frame: Frame,
  context: CanvasRenderingContext2D,
) {
  const { videoWidth, videoHeight } = video
  const width = context.canvas.width
  const height = context.canvas.height
  context.drawImage(
    video, frame.left * videoWidth, frame.top * videoHeight,
    frame.width * videoWidth, frame.height * videoHeight, 0, 0, width, height,
  )
  const pixels = context.getImageData(0, 0, width, height).data
  const profile = new Float32Array(height * 4)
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
        contrast += difference
      }
      previousGray = gray
    }
  }
  return {
    profile,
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

/**
 * Establish a baseline for light paper on a dark surface. Compare averages
 * across several rows so text and folds are less likely to look like edges.
 */
export function locatePaperEdges(
  video: HTMLVideoElement,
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
      let best = 20
      let edge: number | null = null
      for (let x = from; x < to; x++) {
        const difference = direction * (columns[x + 1] + columns[x + 2] - columns[x - 1] - columns[x - 2]) / 2
        if (difference > best) {
          best = difference
          edge = x
        }
      }
      return edge
    }

    const left = find(2, Math.floor(width * 0.4), 1)
    const right = find(Math.ceil(width * 0.6), width - 2, -1)
    if (left === null || right === null) return null
    return { left: left / width, right: right / width }
  }

  const upper = scanBand(Math.round(height * 0.33))
  const lower = scanBand(Math.round(height * 0.67))
  if (!upper || !lower) return null
  const left = (upper.left + lower.left) / 2
  const right = (upper.right + lower.right) / 2
  const tilt = (lower.left + lower.right - upper.left - upper.right) / 2
  return { center: (left + right) / 2, fraction: right - left, tilt: Math.abs(tilt) }
}

export function captureFrame(video: HTMLVideoElement, frame: Frame, profile: Float32Array): Shot {
  const start = performance.now()
  const { videoWidth, videoHeight } = video
  const scale = Math.min(1, 1920 / Math.max(videoWidth, videoHeight))
  const image = makeCanvas(Math.round(videoWidth * scale), Math.round(videoHeight * scale))
  context2d(image).drawImage(video, 0, 0, image.width, image.height)
  return {
    image, frame, profile, sourceWidth: videoWidth, sourceHeight: videoHeight,
    elapsedMs: performance.now() - start,
  }
}

function cropSize(shot: Shot) {
  return { width: shot.image.width * shot.frame.width, height: shot.image.height * shot.frame.height }
}

export function overlapPreview(shot: Shot, fraction: number) {
  const source = cropSize(shot)
  const width = 360
  const height = Math.max(1, Math.round(width * source.height / source.width * fraction))
  const preview = makeCanvas(width, height)
  context2d(preview).drawImage(
    shot.image, shot.image.width * shot.frame.left,
    shot.image.height * shot.frame.top + source.height * (1 - fraction),
    source.width, source.height * fraction, 0, 0, width, height,
  )
  return preview.toDataURL('image/jpeg', 0.72)
}

export type Correction = { crop: boolean; degrees: number; contrast: boolean }

export function createResult(shots: Shot[], overlaps: number[], correction: Correction) {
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

  // Split the shared area at its center to avoid drawing any row twice.
  const trim = overlaps.map((fraction, index) => {
    return Math.round(Math.min(heights[index], heights[index + 1]) * fraction / 2)
  })
  const visibleHeights = heights.map((height, index) => height - (trim[index - 1] ?? 0) - (trim[index] ?? 0))
  const height = visibleHeights.reduce((total, section) => total + section, 0)
  if (height > maxResultHeight || width * height > maxResultPixels) {
    throw new Error('合成画像が試作の上限を超えました。区間を個別に確認してください。')
  }

  const canvas = makeCanvas(width, height)
  const ctx = context2d(canvas)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.filter = correction.contrast ? 'grayscale(1) contrast(1.25)' : 'none'
  let y = 0
  for (const [index, shot] of shots.entries()) {
    const source = sources[index]
    const sourceTop = crop ? shot.frame.top * shot.image.height : 0
    const sourceLeft = crop ? shot.frame.left * shot.image.width : 0
    const yScale = source.height / heights[index]
    const visibleHeight = visibleHeights[index]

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
      rotation.drawImage(shot.image, sourceLeft, sourceTop, source.width, source.height,
        -width / 2, -height / 2, width, height)
      return { canvas: rotated, milliseconds: performance.now() - started }
    }

    ctx.drawImage(shot.image, sourceLeft, sourceTop + (trim[index - 1] ?? 0) * yScale,
      source.width, visibleHeight * yScale, 0, y, width, visibleHeight)
    y += visibleHeight
  }
  return { canvas, milliseconds: performance.now() - started }
}
