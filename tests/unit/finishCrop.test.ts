import { expect, it } from 'vitest'
import { paperInsets } from '../../src/prototype/p07/finishCrop'

function sheet(height: number, background = 40) {
  const pixels = new Uint8Array(200 * height).fill(background)
  for (let y = 15; y < height - 18; y++) {
    pixels.fill(230, y * 200 + 20, y * 200 + 175)
    if (y % 16 < 4) pixels.fill(30, y * 200 + 21, y * 200 + 170)
  }
  return pixels
}

for (const height of [280, 1200]) {
  it(`keeps a margin around all four edges at height ${height}`, () => {
    expect(paperInsets(sheet(height), 200, height)).toEqual({ left: 18, right: 23, top: 13, bottom: 16 })
  })
}

it('protects the outermost displaced segment and a side that touches the frame', () => {
  const pixels = sheet(1200)
  for (let y = 90; y < 160; y++) pixels.fill(230, y * 200 + 8, y * 200 + 200)
  expect(paperInsets(pixels, 200, 1200)).toEqual({ left: 6, right: 0, top: 13, bottom: 16 })
})

it('reports a bottom search limit without changing the crop', () => {
  const pixels = sheet(280)
  pixels.fill(40, 180 * 200)
  const log: string[] = []
  const result = paperInsets(pixels, 200, 280, log)
  expect(result).toEqual(paperInsets(pixels, 200, 280))
  expect(result.bottom).toBe(0)
  expect(log).toContain('下辺 不採用 0px（探索上限到達）')
  expect(log).toContain('上辺 採用 13px（5帯一致・余白保護）')
})

it('keeps low contrast backgrounds and full bleed paper', () => {
  for (const background of [205, 230]) {
    expect(paperInsets(sheet(280, background), 200, 280)).toEqual({ left: 0, right: 0, top: 0, bottom: 0 })
  }
})
