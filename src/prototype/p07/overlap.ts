export const analysisRows = 160
const columns = 4

export type Overlap = {
  fraction: number
  score: number
  margin: number
  confident: boolean
}

/**
 * Compare the bottom of the previous segment to the top of the next one.
 * Profiles use four columns of horizontal luminance differences per row.
 */
export function findOverlap(previous: Float32Array, current: Float32Array): Overlap {
  const candidates = []
  for (let rows = 24; rows <= 72; rows++) {
    const start = previous.length - rows * columns
    let sumA = 0
    let sumB = 0
    let sumAA = 0
    let sumBB = 0
    let sumAB = 0
    const size = rows * columns
    for (let index = 0; index < size; index++) {
      const a = previous[start + index]
      const b = current[index]
      sumA += a
      sumB += b
      sumAA += a * a
      sumBB += b * b
      sumAB += a * b
    }
    const varianceA = sumAA - sumA * sumA / size
    const varianceB = sumBB - sumB * sumB / size
    const score = Math.min(varianceA, varianceB) / size < 0.6
      ? -1
      : (sumAB - sumA * sumB / size) / Math.sqrt(varianceA * varianceB)
    candidates.push({ rows, score })
  }

  const best = candidates.reduce((left, right) => right.score > left.score ? right : left)
  const alternative = Math.max(...candidates.filter(({ rows }) => Math.abs(rows - best.rows) >= 4).map(({ score }) => score))
  const margin = best.score - alternative
  return {
    fraction: best.rows / analysisRows,
    score: best.score,
    margin,
    confident: best.score >= 0.76 && margin >= 0.08,
  }
}
