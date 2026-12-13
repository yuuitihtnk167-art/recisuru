import { useMemo } from 'react'
import type { Shot } from './images'
import { detectPaperOutline, rectifyPaper } from './paperOutline'
import type { PaperCorners } from './paperOutline'

const clamp = (value: number) => Math.max(0, Math.min(1, value))

export function useShortReceipt(shot: Shot | undefined) {
  return useMemo(() => shot && correctSingleImage(shot), [shot])
}

export function correctSingleImage(shot: Pick<Shot, 'image' | 'liveOutline'>) {
  // Keep a small safety margin around the detected outline to protect print at the edge.
  const { image, liveOutline } = shot
  let outline = detectPaperOutline(image)
  if (liveOutline) {
    const agrees = (candidate: PaperCorners | null): candidate is PaperCorners =>
      candidate !== null && candidate.every(({ x, y }, index) =>
        Math.hypot(x - liveOutline[index].x, y - liveOutline[index].y) <= 0.045)
    if (!agrees(outline)) {
      const refined = detectPaperOutline(image, true)
      outline = agrees(refined) ? refined : null
    }
  }
  if (!outline) return { outline, canvas: image, rect: { top: 0, left: 0, right: image.width, bottom: image.height } }
  const center = outline.reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }), { x: 0, y: 0 })
  const padded = outline.map(({ x, y }) => ({
    x: clamp(center.x + (x - center.x) * 1.018), y: clamp(center.y + (y - center.y) * 1.018),
  })) as PaperCorners
  return { outline, ...rectifyPaper(image, padded) }
}
