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
  compensated?: boolean
}

function columnCorrelation(previous: Float32Array, current: Float32Array, rows: number, width: number,
  rowFrom = 0, rowTo = rows, columnFrom = 0, columnTo = width) {
  const start = previous.length - rows * width
  const rowCount = rowTo - rowFrom
  let varianceA = 0
  let varianceB = 0
  let covariance = 0
  // A consistently dark column or a paper edge can look similar even
  // when two sections do not overlap. Compare fluctuations within columns.
  for (let col = columnFrom; col < columnTo; col++) {
    let sumA = 0
    let sumB = 0
    let sumAA = 0
    let sumBB = 0
    let sumAB = 0
    for (let row = rowFrom; row < rowTo; row++) {
      const index = row * width + col
      const a = previous[start + index]
      const b = current[index]
      sumA += a
      sumB += b
      sumAA += a * a
      sumBB += b * b
      sumAB += a * b
    }
    varianceA += sumAA - sumA * sumA / rowCount
    varianceB += sumBB - sumB * sumB / rowCount
    covariance += sumAB - sumA * sumB / rowCount
  }
  if (Math.min(varianceA, varianceB) / (rowCount * (columnTo - columnFrom)) < 0.6) return -1
  return covariance / Math.sqrt(varianceA * varianceB)
}

function verticalEvidence(previous: Float32Array, current: Float32Array, rows: number) {
  const middle = Math.floor(rows / 2)
  return Math.min(
    columnCorrelation(previous, current, rows, detailColumns, 0, middle, 1, detailColumns - 1),
    columnCorrelation(previous, current, rows, detailColumns, middle, rows, 1, detailColumns - 1),
  )
}

type PrintProfile = { profile: Float32Array; detail: Float32Array }

export function confirmCompensatedOverlap(original: Overlap, previous: PrintProfile, current: PrintProfile): Overlap {
  const alternate = findOverlap(previous.profile, current.profile, { previous: previous.detail, current: current.detail })
  if (!alternate.confident || (original.score >= 0.70 && original.margin >= 0.08
    && Math.abs(original.fraction - alternate.fraction) > 4 / analysisRows)) return original
  const rows = Math.round(alternate.fraction * analysisRows)
  const colMiddle = detailColumns / 2
  const match = (from: number, to: number, left: number, right: number) =>
    columnCorrelation(previous.detail, current.detail, rows, detailColumns, from, to, left, right)
  // A fold, a rule or a single printed column should not decide a recovery.
  const horizontal = Math.min(match(0, rows, 1, colMiddle), match(0, rows, colMiddle, detailColumns - 1))
  const vertical = verticalEvidence(previous.detail, current.detail, rows)
  return horizontal >= 0.60 && vertical >= 0.60 ? { ...alternate, compensated: true } : original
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
  const confident = best.score >= 0.76 && margin >= 0.08 && (!detail
    || ((best.detailScore ?? -1) >= 0.6 && verticalEvidence(detail.previous, detail.current, best.rows) >= 0.36))
  return {
    fraction: best.rows / analysisRows,
    score: best.score,
    margin,
    confident,
    detail: best.detailScore,
    cut: confident && detail ? quietCut(detail.previous, detail.current, best.rows) : undefined,
  }
}
