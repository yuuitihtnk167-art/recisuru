export const analysisRows = 160
const columns = 4
export const detailColumns = 24

export type Overlap = {
  fraction: number
  score: number
  margin: number
  confident: boolean
  detail?: number
  cut?: number
}

function columnCorrelation(previous: Float32Array, current: Float32Array, rows: number, width: number) {
  const start = previous.length - rows * width
  let varianceA = 0
  let varianceB = 0
  let covariance = 0
  // A consistently dark column or a paper edge can look similar even
  // when two sections do not overlap. Compare fluctuations within columns.
  for (let col = 0; col < width; col++) {
    let sumA = 0
    let sumB = 0
    let sumAA = 0
    let sumBB = 0
    let sumAB = 0
    for (let row = 0; row < rows; row++) {
      const index = row * width + col
      const a = previous[start + index]
      const b = current[index]
      sumA += a
      sumB += b
      sumAA += a * a
      sumBB += b * b
      sumAB += a * b
    }
    varianceA += sumAA - sumA * sumA / rows
    varianceB += sumBB - sumB * sumB / rows
    covariance += sumAB - sumA * sumB / rows
  }
  if (Math.min(varianceA, varianceB) / (rows * width) < 0.6) return -1
  return covariance / Math.sqrt(varianceA * varianceB)
}

function quietCut(previous: Float32Array, current: Float32Array, rows: number) {
  const start = previous.length - rows * detailColumns
  let cut = Math.round(rows / 2)
  let leastInk = Infinity
  for (let row = Math.ceil(rows * 0.3); row <= Math.floor(rows * 0.7); row++) {
    let ink = 0
    for (let nearby = row - 1; nearby <= row + 1; nearby++) {
      for (let col = 1; col < detailColumns - 1; col++) {
        const index = nearby * detailColumns + col
        ink += Math.max(previous[start + index], current[index])
      }
    }
    if (ink < leastInk || (ink === leastInk && Math.abs(row - rows / 2) < Math.abs(cut - rows / 2))) {
      leastInk = ink
      cut = row
    }
  }
  return cut / rows
}

/**
 * Compare the bottom of the previous segment to the top of the next one.
 * Profiles use four columns of horizontal luminance differences per row.
 */
export function findOverlap(
  previous: Float32Array,
  current: Float32Array,
  detail?: { previous: Float32Array; current: Float32Array },
): Overlap {
  const candidates = []
  for (let rows = 24; rows <= 72; rows++) {
    const score = columnCorrelation(previous, current, rows, columns)
    const detailScore = detail && columnCorrelation(detail.previous, detail.current, rows, detailColumns)
    const rank = detailScore === undefined ? score : 0.6 * score + 0.4 * detailScore
    candidates.push({ rows, score, detailScore, rank })
  }

  const best = candidates.reduce((left, right) => right.rank > left.rank ? right : left)
  const alternative = Math.max(...candidates.filter(({ rows }) => Math.abs(rows - best.rows) >= 4).map(({ rank }) => rank))
  const margin = best.rank - alternative
  const confident = best.score >= 0.76 && margin >= 0.08 && (best.detailScore === undefined || best.detailScore >= 0.6)
  return {
    fraction: best.rows / analysisRows,
    score: best.score,
    margin,
    confident,
    detail: best.detailScore,
    cut: confident && detail ? quietCut(detail.previous, detail.current, best.rows) : undefined,
  }
}
