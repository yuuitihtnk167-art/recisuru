import { context2d, makeCanvas, previewPlan, scanPaperBands } from './images'
import type { StitchPlan } from './images'
import { fitCenterline } from './straighten'

type Source = ReturnType<typeof previewPlan>

// Render in bounded strips, reusing the unedited stitch and global row offsets.
// Equal integer shifts are copied together, without resampling any glyphs.
export function shiftedPlan(plan: StitchPlan, offsets: Float32Array, pad: number): StitchPlan {
  const { width, height } = plan
  return { width: width + 2 * pad, height, draw(ctx) {
    const inverse = ctx.getTransform().inverse()
    const ys = [0, ctx.canvas.width].flatMap(x => [0, ctx.canvas.height].map(y =>
      inverse.transformPoint({ x, y }).y))
    const first = Math.max(0, Math.floor(Math.min(...ys)) - 2)
    const end = Math.min(height, Math.ceil(Math.max(...ys)) + 2)
    if (end <= first) return
    const rows = Math.min(1024, end - first)
    const raw = makeCanvas(width, rows), shifted = makeCanvas(width + 2 * pad, rows)
    const src = context2d(raw), dest = context2d(shifted)
    try {
      for (let y = first; y < end; y += rows) {
        const n = Math.min(rows, end - y)
        src.fillStyle = dest.fillStyle = '#fff'
        src.fillRect(0, 0, width, n)
        dest.fillRect(0, 0, shifted.width, n)
        src.save()
        src.translate(0, -y)
        plan.draw(src)
        src.restore()
        for (let start = 0; start < n;) {
          const dx = Math.round(offsets[y + start])
          let stop = start + 1
          while (stop < n && Math.round(offsets[y + stop]) === dx) stop++
          dest.drawImage(raw, 0, start, width, stop - start, pad + dx, start, width, stop - start)
          start = stop
        }
        ctx.drawImage(shifted, 0, 0, shifted.width, n, 0, y, shifted.width, n)
      }
    } finally {
      raw.width = shifted.width = 1
    }
  } }
}

export function straightenSource(source: Source) {
  const start = performance.now()
  const { plan, canvas } = source
  if (!plan.outline) return { reason: '輪郭情報なし' }
  const { samples, count } = plan.outline()
  // Require independent dark-to-light transitions on the actual composite.
  const probe = context2d(makeCanvas(512, 1536), { willReadFrequently: true })
  const observed = scanPaperBands(canvas, probe, samples.map(p => p.y / plan.height), true)
  const confirmed = samples.filter((p, i) => {
    const b = observed[i]
    return b && Math.max(Math.abs(b.left * plan.width - p.left),
      Math.abs(b.right * plan.width - p.right)) < plan.width * 0.025
  })
  const fit = fitCenterline(confirmed, plan.width, plan.height, count)
  if (!fit.offsets) return { reason: fit.reason }
  // Reuse the exact pixels when the stitch fits in one canvas. Re-rendering
  // transformed shots per strip can round subpixel coordinates differently.
  const original = canvas.width === plan.width && canvas.height === plan.height
    ? { ...plan, draw(ctx: CanvasRenderingContext2D) { ctx.drawImage(canvas, 0, 0) } }
    : plan
  const corrected = previewPlan(shiftedPlan(original, fit.offsets, fit.pad), start)
  return { corrected, before: fit.before, after: fit.after }
}
