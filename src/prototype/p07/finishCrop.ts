import { samplePaperGray } from './paperOutline'
import type { ReceiptEdit } from './receiptGeometry'

// Work on the assembled preview, never on individual seams. As in
// findSegmentPaper, look for bright paper across multiple bands, not ink.
export function paperInsets(gray: Uint8Array, width: number, height: number, log?: string[]) {
  const short = Math.min(width, height)
  const pad = Math.max(2, Math.ceil(short * 0.009))
  log?.push(`解析 ${width}×${height} px・位置は各辺からの距離・明暗差は紙基準−外側1px目・不採用後の残りの帯は未評価`)
  function inset(side: string, length: number, span: number, pixel: (depth: number, across: number) => number) {
    const result = (value: number, reason: string) => {
      log?.push(`${side}辺 ${value ? '採用' : '不採用'} ${value}px（${reason}）`)
      return value
    }
    if (short < 48) return result(0, '短辺48px未満')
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
      const band = positions.length + 1
      log?.push(`${side}帯${band} 明暗差${paper - brightness(1)} 紙基準${paper}`)
      if (paper < 115) return result(0, '紙基準115未満・未探索')
      threshold = Math.min(threshold, paper - 52)
      // Fractional segment bounds can leave a one-pixel white canvas rim.
      let depth = 1
      while (depth < length * 0.32 && brightness(depth) < paper - 52) depth++
      log?.push(`${side}帯${band} 位置${depth >= length * 0.32 ? 'なし' : depth} 上限${(length * 0.32).toFixed(2)}px${depth >= length * 0.32 ? '到達' : '未到達'}`)
      if (depth <= pad || depth >= length * 0.32) return result(0, depth <= pad ? '保護余白内' : '探索上限到達')
      // A gradual lighting change or a narrow highlight isn't a paper edge.
      const inside = Array.from({ length: 9 }, (_, i) => brightness(depth + i))
      if (inside.filter(value => value >= paper - 22).length < 5) return result(0, '内側の明部が5点未満')
      positions.push(depth)
    }
    const nearest = Math.min(...positions)
    if (Math.max(...positions) - nearest > short * 0.045) return result(0, '5帯の位置差が短辺の4.5%超')
    // Include protruding corners and shifted segments outside the five bands.
    // Ignore only the outer rasterization rim, within the safety margin.
    for (let d = 1; d < nearest; d++) {
      for (let i = 1; i < span - 1; i++) {
        if (pixel(d, i) >= threshold) return result(Math.max(0, d - pad), '帯外の明部を保護')
      }
    }
    return result(nearest - pad, '5帯一致・余白保護')
  }
  return {
    left: inset('左', width, height, (x, y) => gray[y * width + x]),
    right: inset('右', width, height, (x, y) => gray[y * width + width - 1 - x]),
    top: inset('上', height, width, (y, x) => gray[y * width + x]),
    bottom: inset('下', height, width, (y, x) => gray[(height - 1 - y) * width + x]),
  }
}

export function suggestFinishCrop(image: HTMLCanvasElement, initial: ReceiptEdit, log?: string[]) {
  const { width, height } = image
  const { rect } = initial
  // The four-corner perspective correction already supplied a padded frame.
  if (rect.left || rect.top || rect.right !== width || rect.bottom !== height) {
    log?.push('補正枠あり・四辺の自動探索なし')
    return initial
  }
  const w = Math.min(width, 480), h = Math.min(height, 1200)
  const { left, right, top, bottom } = paperInsets(samplePaperGray(image, w, h), w, h, log)
  if (!left && !right && !top && !bottom) return initial
  return { ...initial, rect: {
    left: Math.floor(left * width / w), right: width - Math.floor(right * width / w),
    top: Math.floor(top * height / h), bottom: height - Math.floor(bottom * height / h),
  } }
}
