import { describe, expect, it } from 'vitest'
import { analysisRows, findOverlap } from '../../src/prototype/p07/overlap'

function profileAt(start: number, pixel: (row: number, col: number) => number) {
  return Float32Array.from(
    { length: analysisRows * 4 },
    (_, index) => pixel(start + Math.floor(index / 4), index % 4),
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
})
