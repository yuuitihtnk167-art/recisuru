import { describe, expect, it } from 'vitest'
import { analysisRows, detailColumns, findOverlap } from '../../src/prototype/p07/overlap'

function profileAt(start: number, pixel: (row: number, col: number) => number, columns = 4) {
  return Float32Array.from(
    { length: analysisRows * columns },
    (_, index) => pixel(start + Math.floor(index / columns), index % columns),
  )
}

describe('P07 の重なり判定', () => {
  it('既知の25%重なりを位置と明るさに差がある特徴量から拾う', () => {
    const pixel = (row: number, col: number) => ((row * 3121 + col * 101) ^ (row * 91 + col * 19)) % 83
    const original = profileAt(0, pixel)
    const next = profileAt(120, (row, col) => 3 + 0.78 * pixel(row, col))
    const result = findOverlap(original, next)
    expect(result.confident).toBe(true)
    expect(result.fraction).toBe(0.25)
  })

  it('枠内の無地と、反復行で候補が同点になる場合は確定しない', () => {
    const blank = profileAt(0, () => 0)
    expect(findOverlap(blank, blank).confident).toBe(false)
    const stripes = (row: number, col: number) => (row % 5) * (col + 1)
    const repeated = findOverlap(profileAt(0, stripes), profileAt(120, stripes))
    expect(repeated.score).toBeGreaterThan(0.95)
    expect(repeated.confident).toBe(false)
  })

  it('探索範囲より短い重なりは確定しない', () => {
    const pixel = (row: number, col: number) => ((row * 3121 + col * 101) ^ (row * 91 + col * 19)) % 83
    expect(findOverlap(profileAt(0, pixel), profileAt(152, pixel)).confident).toBe(false)
  })

  it('反復する行を細部で区別し、両方の画像で文字の少ない行を継ぎ目にする', () => {
    const repeatedRows = (row: number, col: number) => (row % 8) * (col + 1)
    const characters = (row: number, col: number) => row >= 133 && row <= 135
      ? 0 : 1 + (((row * 3121 + col * 101) ^ (row * 91 + col * 19)) % 83)
    const previous = profileAt(0, repeatedRows)
    const current = profileAt(120, repeatedRows)
    const detail = { previous: profileAt(0, characters, detailColumns), current: profileAt(120, characters, detailColumns) }
    const result = findOverlap(previous, current, detail)
    expect(result.confident).toBe(true)
    expect(result.fraction).toBe(0.25)
    expect(result.cut).toBe(0.35)
    const ambiguous = findOverlap(previous, current, {
      previous: profileAt(0, repeatedRows, detailColumns), current: profileAt(120, repeatedRows, detailColumns),
    })
    expect(ambiguous.confident).toBe(false)
    expect(ambiguous.cut).toBeUndefined()
  })
})
