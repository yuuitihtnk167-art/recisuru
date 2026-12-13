// Coordinates are pixels in the two reduced crops. Map the later crop (u,v)
// into the earlier (x,y). The paper edges need not be visible.
export type Pair = { x: number; y: number; u: number; v: number }
export type Similarity = { a: number; b: number; tx: number; ty: number }
export type PrintImage = { width: number; height: number; pixels: Uint8Array; detail: Uint8Array }

function residual(t: Similarity, p: Pair) {
  return (t.a * p.u - t.b * p.v + t.tx - p.x) ** 2 + (t.b * p.u + t.a * p.v + t.ty - p.y) ** 2
}

function fit(points: Pair[]) {
  let x = 0, y = 0, u = 0, v = 0
  for (const p of points) {
    x += p.x; y += p.y; u += p.u; v += p.v
  }
  x /= points.length; y /= points.length; u /= points.length; v /= points.length
  let dot = 0, cross = 0, norm = 0
  for (const p of points) {
    dot += (p.x - x) * (p.u - u) + (p.y - y) * (p.v - v)
    cross += (p.y - y) * (p.u - u) - (p.x - x) * (p.v - v)
    norm += (p.u - u) ** 2 + (p.v - v) ** 2
  }
  const a = dot / norm, b = cross / norm
  return { a, b, tx: x - a * u + b * v, ty: y - b * u - a * v }
}

export function consensus(points: Pair[]) {
  if (points.length < 12) return
  // Deterministic RANSAC so opening the same seam again gives the same pose.
  let seed = 31
  const pick = () => points[((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 8) % points.length]
  const hypotheses: { model: Similarity; count: number }[] = []
  for (let i = 0; i < 600; i++) {
    const p = pick(), q = pick()
    if ((p.u - q.u) ** 2 + (p.v - q.v) ** 2 < 32 ** 2) continue
    const model = fit([p, q])
    if (model.a < 0.55 || model.a > 1.7 || Math.abs(model.b) > model.a * 0.17) continue
    const count = points.filter(point => residual(model, point) < 2.5 ** 2).length
    hypotheses.push({ model, count })
  }
  const best = hypotheses.sort((l, r) => r.count - l.count)[0]
  if (!best || best.count < 10) return
  let model = best.model
  for (const limit of [2.5, 2, 1.8]) {
    const inliers = points.filter(p => residual(model, p) < limit ** 2)
    if (inliers.length < 8) return
    model = fit(inliers)
  }
  const inliers = points.filter(p => residual(model, p) < 4)
  const span = (key: 'x' | 'y') => Math.max(...inliers.map(p => p[key])) - Math.min(...inliers.map(p => p[key]))
  // A second coherent alignment on different rows signals repeated print.
  const alternate = hypotheses.find(h => inliers.filter(p => residual(h.model, p) < 36).length < inliers.length / 4)
  const error = Math.sqrt(inliers.reduce((sum, p) => sum + residual(model, p), 0) / inliers.length)
  const count = inliers.length
  const rival = alternate?.count ?? 0
  const distributed = rival < count * 0.65
    && span('x') >= 65 && span('y') >= 35 && error < 1.35
    && Math.abs(model.b) < model.a * 0.14 && model.a > 0.6 && model.a < 1.6
  const reliable = distributed && count >= 15 && count >= points.length * 0.22
  const precise = distributed && count >= 12 && error < 0.65 && count >= points.length * 0.2
  return { ...model, count, rival, error, reliable, precise }
}

// Standardized 7x7 patches with stride two. Store only the search band.
function patches(image: PrintImage, bottom: boolean) {
  const { width, height, pixels } = image
  const start = bottom ? Math.floor(height * 0.5) : 0
  const end = bottom ? height : Math.ceil(height * 0.5)
  const energy = new Float32Array(width * (end - start))
  const signs = new Uint32Array(energy.length)
  const data = new Float32Array(energy.length * 49)
  const offsets = Array.from({ length: 49 }, (_, j) => (Math.floor(j / 7) - 3) * width * 2 + (j % 7 - 3) * 2)
  for (let y = start + 7; y < end - 7; y++) {
    for (let x = 7; x < width - 7; x++) {
      const index = y * width + x
      let sum = 0, squares = 0
      for (const offset of offsets) {
        const value = pixels[index + offset]
        sum += value
        squares += value * value
      }
      const norm = Math.sqrt(Math.max(0, squares - sum * sum / 49))
      if (norm < 42) continue
      const i = index - start * width
      energy[i] = norm
      let bits = 0
      for (let j = 0; j < 49; j++) {
        const value = pixels[index + offsets[j]] - sum / 49
        data[i * 49 + j] = value / norm
        if (j % 3 !== 1) bits = bits << 1 | Number(value > 0)
      }
      signs[i] = bits
    }
  }
  return { energy, data, signs, start, rows: end - start }
}

// Independently re-match a grid in the overlap at twice the resolution.
// This rejects fits supported only by repeated strokes or a single fold.
function refine(first: PrintImage, second: PrintImage, model: Similarity) {
  const w = first.width * 2, width = second.width * 2
  const { a, b, tx, ty } = model
  const points: Pair[] = []
  const samples = new Float32Array(81)
  for (let v = 12; v < second.height; v += 15) {
    for (let u = Math.floor(width * 0.15); u < width * 0.85; u += 19) {
      const x = Math.round(a * u - b * v + 2 * tx + (a - b - 1) / 2)
      const y = Math.round(b * u + a * v + 2 * ty + (a + b - 1) / 2)
      if (x < 17 || x >= w - 17 || y < first.height || y >= first.height * 2 - 17) continue
      let sum = 0, square = 0
      for (let j = 0; j < 81; j++) {
        const dx = (j % 9 - 4) * 2, dy = (Math.floor(j / 9) - 4) * 2
        const value = second.detail[(v + Math.round((a * dy - b * dx) / (a*a + b*b))) * width
          + u + Math.round((a * dx + b * dy) / (a*a + b*b))]
        samples[j] = value
        sum += value
        square += value * value
      }
      const energy = square - sum * sum / 81
      if (energy < 81 * 8 ** 2) continue
      let best = 0.72, bx = 0, by = 0
      for (let sy = y - 7; sy <= y + 7; sy++) {
        for (let sx = x - 7; sx <= x + 7; sx++) {
          let total = 0, squared = 0, dot = 0
          for (let k = 0, row = sy - 8; row <= sy + 8; row += 2) {
            for (let col = sx - 8; col <= sx + 8; col += 2, k++) {
              const value = first.detail[row * w + col]
              total += value
              squared += value * value
              dot += value * samples[k]
            }
          }
          const variance = squared - total * total / 81
          if (variance < 81 * 6 ** 2) continue
          const score = (dot - total * sum / 81) / Math.sqrt(energy * variance)
          if (score > best) { best = score; bx = sx; by = sy }
        }
      }
      if (best > 0.72) points.push({ x: (bx - 0.5) / 2, y: (by - 0.5) / 2, u: (u - 0.5) / 2, v: (v - 0.5) / 2 })
    }
  }
  let adjusted: Similarity = consensus(points) ?? model
  for (const radius of [2.8, 1.6, 1]) {
    const good = points.filter(p => residual(adjusted, p) < radius ** 2)
    if (good.length < 12) return
    adjusted = fit(good)
  }
  const good = points.filter(p => residual(adjusted, p) < 1.35 ** 2)
  if (good.length < Math.max(12, points.length * 0.45)
    || new Set(good.map(p => p.v)).size < 4 || new Set(good.map(p => p.u)).size < 5) return
  return { ...adjusted, verified: good.length }
}

function search(first: PrintImage, second: PrintImage, left: ReturnType<typeof patches>, scale: number) {
  const right = patches(second, false)
  const points: Pair[] = []
  const w = first.width, width = second.width
  const candidates: number[] = []
  for (let y = 8; y < left.rows - 7; y += 16) {
    for (let x = Math.floor(w * 0.13); x < w * 0.87; x += 16) {
      let i = 0
      for (let k = y; k < Math.min(y + 14, left.rows - 7); k++) {
        for (let l = x; l < Math.min(x + 14, w - 7); l++) {
          if (left.energy[k * w + l] > left.energy[i]) i = k * w + l
        }
      }
      if (!i) continue
      const px = i % w, py = left.start + Math.floor(i / w)
      const center = Math.round(px - (w - width) / 2)
      const from = Math.max(7, center - 52), to = Math.min(width - 7, center + 53)
      const end = Math.min(right.rows - 7, Math.ceil(right.rows - (first.height - py) * 0.55))
      let best = 0.67, winner = -1
      candidates.length = 0
      for (let row = 7; row < end; row++) {
        for (let j = row * width + from; j < row * width + to; j++) {
          if (!right.energy[j]) continue
          // Reject incompatible light/dark patterns before the full dot product.
          let bits = left.signs[i] ^ right.signs[j]
          bits -= (bits >>> 1) & 0x55555555
          bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333)
          if ((Math.imul((bits + (bits >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) > 10) continue
          let score = 0
          for (let n = 0; n < 49; n++) score += left.data[i * 49 + n] * right.data[j * 49 + n]
          if (score >= best - 0.012) candidates.push(j, score)
          if (score > best) { winner = j; best = score }
        }
      }
      if (winner < 0) continue
      const u = winner % width, v = Math.floor(winner / width)
      let ambiguous = false
      for (let k = 0; k < candidates.length; k += 2) {
        const j = candidates[k]
        if (candidates[k + 1] >= best - 0.012 && (Math.abs(Math.floor(j / width) - v) > 4 || Math.abs(j % width - u) > 4)) {
          ambiguous = true
          break
        }
      }
      if (!ambiguous && !points.some(p => Math.abs(p.u - u) < 3 && Math.abs(p.v - v) < 3)) {
        points.push({ x: px, y: py, u: (u + 0.5) / scale - 0.5, v: (v + 0.5) / scale - 0.5 })
      }
    }
  }
  return { matches: points.length, model: consensus(points) }
}

function smaller(image: PrintImage, scale: number) {
  const width = Math.floor(image.width * scale), height = Math.floor(image.height * scale)
  const pixels = new Uint8Array(width * height)
  for (let y = 0; y < Math.ceil(height / 2); y++) {
    for (let x = 0; x < width; x++) {
      const u = Math.floor((x + 0.5) * 2 / scale - 0.5), v = Math.floor((y + 0.5) * 2 / scale - 0.5)
      const i = v * image.width * 2 + u, j = i + image.width * 2
      pixels[y * width + x] = (image.detail[i] + image.detail[i+1] + image.detail[j] + image.detail[j+1]) / 4
    }
  }
  return { ...image, pixels, width, height }
}

export function matchPrint(first: PrintImage, second: PrintImage) {
  const left = patches(first, true)
  const base = search(first, second, left, 1)
  // Retry a change of camera distance only if there is no competing model.
  const result = base.model || base.matches < 15 ? base : search(first, smaller(second, 0.85), left, 0.85)
  const { matches, model } = result
  const fine = model && (model.reliable || model.precise) ? refine(first, second, model) : undefined
  return { matches, model: model && { ...model, ...fine, sparse: !model.reliable,
    reliable: Boolean(fine && (model.reliable || fine.verified >= 50)) } }
}
