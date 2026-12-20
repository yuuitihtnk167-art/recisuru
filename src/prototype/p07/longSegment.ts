import { context2d, findSegmentPaper, guideFrame, makeCanvas, scanPaperBands } from './images'
import type { Crop, Shot } from './images'
import { rectifyPaper } from './paperOutline'
import type { PaperCorners } from './paperOutline'

type Band = NonNullable<ReturnType<typeof scanPaperBands>[number]>
type Sides = { left: (y: number) => number; right: (y: number) => number; slope: number; error: number; bands: number }
type Prepared = { shot: Shot; angle?: number; taper?: number; bands?: number; error?: number }
const prepared = new WeakMap<Shot, Prepared>()
const scanPositions = [0.10, 0.17, 0.25, 0.33, 0.42, 0.50, 0.58, 0.67, 0.75, 0.83, 0.90]
const tolerance = 0.012

function fitSides(bands: Band[]): Sides | undefined {
  let best: Band[] = []
  let lowestError = Infinity
  for (const upper of bands) {
    for (const lower of bands) {
      const span = lower.y - upper.y
      if (span < 0.32) continue
      const candidates = bands.map((band) => {
        const fraction = (band.y - upper.y) / span
        return { band, error: Math.max(...(['left', 'right'] as const).map((side) =>
          Math.abs(band[side] - (upper[side] + fraction * (lower[side] - upper[side]))))) }
      }).filter(({ error }) => error <= tolerance)
      const error = candidates.reduce((sum, item) => sum + item.error, 0)
      if (candidates.length > best.length || (candidates.length === best.length && error < lowestError)) {
        best = candidates.map(({ band }) => band)
        lowestError = error
      }
    }
  }
  if (best.length < Math.max(5, Math.ceil(bands.length * 0.7)) || best.at(-1)!.y - best[0].y < 0.35) return
  const meanY = best.reduce((sum, band) => sum + band.y / best.length, 0)
  const variance = best.reduce((sum, band) => sum + (band.y - meanY) ** 2, 0)
  function fit(side: 'left' | 'right') {
    const meanX = best.reduce((sum, band) => sum + band[side] / best.length, 0)
    const slope = best.reduce((sum, band) => sum + (band[side] - meanX) * (band.y - meanY), 0) / variance
    return { slope, at: (y: number) => meanX + slope * (y - meanY) }
  }
  const left = fit('left'), right = fit('right')
  const error = Math.max(...best.map((band) => Math.max(Math.abs(left.at(band.y) - band.left), Math.abs(right.at(band.y) - band.right))))
  if (error > tolerance) return
  return { left: left.at, right: right.at, slope: (left.slope + right.slope) / 2, bands: best.length, error }
}

function prepare(shot: Shot): Prepared {
  const { image } = shot
  const context = context2d(makeCanvas(196, 168), { willReadFrequently: true })
  const bands = scanPaperBands(image, context, scanPositions, true).filter((band): band is Band =>
    band !== null && band.left >= 0.017 && band.right <= 0.983 && band.right - band.left >= 0.24)
  const sides = fitSides(bands)
  if (!sides) return { shot }

  const aspect = image.width / image.height
  const angle = Math.atan(sides.slope * aspect) * 180 / Math.PI
  const frame = guideFrame((shot.guideWidth ?? shot.crop.width * image.width) / image.width)
  const perpendicular = sides.slope * aspect ** 2
  function section(y: number) {
    const center = (sides!.left(y) + sides!.right(y)) / 2
    return ([sides!.left, sides!.right] as const).map((edge) => {
      const slope = edge(1) - edge(0)
      const intersection = y - perpendicular * (edge(y) - center) / (1 + slope * perpendicular)
      return { x: edge(intersection), y: intersection }
    })
  }
  const [a, b] = section(frame.top)
  const [d, c] = section(frame.top + frame.height)
  const width = (left: typeof a, right: typeof a) => Math.hypot((right.x - left.x) * aspect, right.y - left.y)
  const topWidth = width(a, b), bottomWidth = width(d, c)
  const taper = (bottomWidth - topWidth) / ((topWidth + bottomWidth) / 2)
  const measured: Prepared = { shot, angle, taper, bands: sides.bands, error: sides.error }
  // Leave stable sections on the existing rotation/width path and preserve
  // the source pixels when a proposed rectangle would extrapolate too far.
  const corners: PaperCorners = [a, b, c, d]
  if (Math.abs(angle) > 10 || Math.abs(taper) > 0.30
    || corners.some(({ x, y }) => x < 0.02 || x > 0.98 || y < 0.012 || y > 0.988)) {
    return { ...measured, shot: { ...shot, reviewSeam: true } }
  }
  if (Math.abs(taper) < 0.04 && Math.abs(angle) < 2.8) return measured

  const { canvas, rect } = rectifyPaper(image, corners)
  const paperWidth = rect.right - rect.left
  const pad = paperWidth * 0.035
  const left = Math.max(0, rect.left - pad), right = Math.min(canvas.width, rect.right + pad)
  const crop: Crop = {
    left: left / canvas.width, top: rect.top / canvas.height, width: (right - left) / canvas.width,
    height: (rect.bottom - rect.top) / canvas.height, rotation: 0,
  }
  const paperLog = shot.paperLog && [...shot.paperLog, '透視補正後の再検出（左右は投影枠を優先）']
  const paperArea = findSegmentPaper(canvas, crop, paperLog)
  // The projected sides define the safe horizontal crop, including padding.
  // Brightness analysis only controls the outer top and bottom.
  return { ...measured, shot: {
    ...shot, image: canvas, crop, paperLog, paperWidth, rectified: true, reviewSeam: false,
    guideWidth: shot.guideWidth && shot.guideWidth * paperWidth / ((topWidth + bottomWidth) / 2 / aspect * image.width),
    paperArea: { ...paperArea, left: 0, right: 1 },
  } }
}

export function prepareLongSegment(shot: Shot): Prepared {
  const previous = prepared.get(shot)
  if (previous) return previous
  let result: Prepared
  try {
    result = prepare(shot)
  } catch {
    result = { shot: { ...shot, reviewSeam: true } }
  }
  prepared.set(shot, result)
  return result
}
