export type Outline = { y: number; left: number; right: number; segment: number }
const center = (p: Outline) => (p.left + p.right) / 2
const span = (p: Outline) => p.right - p.left
const median = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]

// All distances are in full-resolution stitch coordinates, including page breaks.
export function fitCenterline(samples: Outline[], width: number, height: number, count: number) {
  if (count < 2) return { reason: '分割撮影の対象外' }
  if (samples.length < count * 4) return { reason: '輪郭検出不足（照合点不足）' }
  const paper = median(samples.map(span))
  if (!(paper > width * 0.45 && paper <= width)) return { reason: '紙幅の推定が不安定' }
  const sorted = samples.filter(p => Math.abs(span(p) - paper) <= paper * 0.09
    && p.left >= 0 && p.right <= width && p.y >= 0 && p.y < height).sort((a, b) => a.y - b.y)
  const good = sorted.filter((p, i) => {
    const near = sorted.slice(Math.max(0, i - 2), i + 3)
    return Math.abs(center(p) - median(near.map(center))) < paper * 0.035
  })
  for (let i = 0; i < count; i++) {
    if (good.filter(p => p.segment === i).length < 4) return { reason: `輪郭検出不足（区間${i + 1}の有効点不足）` }
  }
  if (good[0].y > height * 0.13 || good.at(-1)!.y < height * 0.87) return { reason: '輪郭検出不足（上下端）' }
  for (let i = 1; i < good.length; i++) {
    const dy = good[i].y - good[i - 1].y
    if (dy > height / count * 0.48) return { reason: '輪郭検出不足（途中の欠測）' }
    if (Math.abs(center(good[i]) - center(good[i - 1])) > 0.12 * dy + paper * 0.018) {
      return { reason: '中心線が不連続' }
    }
  }

  // Smooth with a local weighted mean. Limit both displacement and row-to-row shear.
  const radius = Math.max(12, paper * 0.18)
  const target = median(good.map(center))
  const offsets = new Float32Array(height)
  let min = Infinity, max = -Infinity
  for (let y = 0; y < height; y++) {
    // Hold the nearest estimate outside observed paper, never extrapolate.
    const row = Math.max(good[0].y, Math.min(y, good[good.length - 1].y))
    let sum = 0, weights = 0
    for (const p of good) {
      const delta = (p.y - row) / radius
      const squared = delta * delta
      const weight = 1 / (1 + squared * squared)
      sum += weight * center(p)
      weights += weight
    }
    const offset = target - sum / weights
    if (!Number.isFinite(offset)) return { reason: '中心線を計算できません' }
    if (Math.abs(offset) > paper * 0.12) return { reason: '安全上限超過（紙幅の12%超）' }
    const previous = offsets[y - 1] ?? offset
    offsets[y] = Math.max(previous - 0.065, Math.min(previous + 0.065, offset))
    min = Math.min(min, offsets[y])
    max = Math.max(max, offsets[y])
  }
  if (max - min < Math.max(3, paper * 0.015)) return { reason: '補正不要（曲がりが小さい）' }
  const before = good.map(center)
  const after = good.map(p => center(p) + Math.round(offsets[Math.floor(p.y)]))
  const spread = (values: number[]) => (Math.max(...values) - Math.min(...values)) / paper
  if (spread(after) >= spread(before) * 0.8) return { reason: '補正効果不足（改善率20%以下）' }
  return { offsets, pad: Math.ceil(Math.max(-min, max)) + 1, before: spread(before), after: spread(after) }
}
