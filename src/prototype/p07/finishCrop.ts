import { samplePaperGray } from './paperOutline'
import type { ReceiptEdit } from './receiptGeometry'

// Work on the assembled preview, never on individual seams. As in
// findSegmentPaper, look for bright paper across multiple bands, not ink.
export function paperInsets(gray: Uint8Array, width: number, height: number) {
  const short = Math.min(width, height)
  const pad = Math.max(2, Math.ceil(short * 0.009))
  function inset(length: number, span: number, pixel: (depth: number, across: number) => number) {
    if (short < 48) return 0
    const positions: number[] = []
    let threshold = 255
    for (const center of [0.28, 0.39, 0.5, 0.61, 0.72]) {
      const start = Math.floor(span * center) - 4
      const brightness = (depth: number) => {
        const samples = Array.from({ length: 9 }, (_, i) => pixel(depth, start + i))
        return samples.sort((a, b) => a - b)[7]
      }
      const middle = Array.from({ length: 21 }, (_, i) => brightness(Math.floor(length * (0.4 + i / 100))))
      const paper = middle.sort((a, b) => a - b)[15]
      if (paper < 115) return 0
      threshold = Math.min(threshold, paper - 52)
      // Fractional segment bounds can leave a one-pixel white canvas rim.
      let depth = 1
      while (depth < length * 0.32 && brightness(depth) < paper - 52) depth++
      if (depth <= pad || depth >= length * 0.32) return 0
      // A gradual lighting change or a narrow highlight isn't a paper edge.
      const inside = Array.from({ length: 9 }, (_, i) => brightness(depth + i))
      if (inside.filter(value => value >= paper - 22).length < 5) return 0
      positions.push(depth)
    }
    const nearest = Math.min(...positions)
    if (Math.max(...positions) - nearest > short * 0.045) return 0
    // Include protruding corners and shifted segments outside the five bands.
    // Ignore only the outer rasterization rim, within the safety margin.
    for (let d = 1; d < nearest; d++) {
      for (let i = 1; i < span - 1; i++) {
        if (pixel(d, i) >= threshold) return Math.max(0, d - pad)
      }
    }
    return nearest - pad
  }
  return {
    left: inset(width, height, (x, y) => gray[y * width + x]),
    right: inset(width, height, (x, y) => gray[y * width + width - 1 - x]),
    top: inset(height, width, (y, x) => gray[y * width + x]),
    bottom: inset(height, width, (y, x) => gray[(height - 1 - y) * width + x]),
  }
}

export function suggestFinishCrop(image: HTMLCanvasElement, initial: ReceiptEdit) {
  const { width, height } = image
  const { rect } = initial
  // The four-corner perspective correction already supplied a padded frame.
  if (rect.left || rect.top || rect.right !== width || rect.bottom !== height) return initial
  const w = Math.min(width, 480), h = Math.min(height, 1200)
  const { left, right, top, bottom } = paperInsets(samplePaperGray(image, w, h), w, h)
  if (!left && !right && !top && !bottom) return initial
  return { ...initial, rect: {
    left: Math.floor(left * width / w), right: width - Math.floor(right * width / w),
    top: Math.floor(top * height / h), bottom: height - Math.floor(bottom * height / h),
  } }
}
