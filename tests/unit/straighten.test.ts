import { expect, it } from 'vitest'
import { fitCenterline } from '../../src/prototype/p07/straighten'

function accepted(...args: Parameters<typeof fitCenterline>) {
  const result = fitCenterline(...args)
  if (!result.offsets) throw Error(result.reason)
  return result
}

function curve(count: number, amplitude = 32) {
  return Array.from({ length: 20 * count }, (_, i) => {
    const y = i * 50 + 25
    const left = 80 + amplitude * Math.sin(2 * Math.PI * y / (1000 * count))
    return { segment: Math.floor(i / 20), left, right: left + 600, y }
  })
}

it('prioritizes the shear limit over the 2% target on a short, sharply bent pair', () => {
  const fit = accepted(curve(2), 760, 2000, 2)
  expect(fit.after).toBeLessThan(fit.before * 0.4)
  expect(fit.offsets.every((x, i, a) => !i || Math.abs(x - a[i - 1]) < 0.06501)).toBe(true)
})

for (const count of [3, 4, 5, 6]) {
  it(`reduces measured drift with ${count} segments, bounds shear and leaves room at both edges`, () => {
    const samples = curve(count)
    const fit = accepted(samples, 760, count * 1000, count)
    const centers = samples.map(p => p.left + 300 + Math.round(fit.offsets[p.y]))
    expect((Math.max(...centers) - Math.min(...centers)) / 600).toBeLessThan(0.02)
    expect(fit.after).toBeLessThan(fit.before)
    expect(fit.offsets.every((x, i, a) => Math.abs(x) < fit.pad && (!i || Math.abs(x - a[i-1]) < 0.06501))).toBe(true)
  })
}

it('corrects rightward drift below the seam without bending the straight top', () => {
  const samples = curve(2, 0).map(p => {
    const dx = Math.max(0, p.y - 1000) * 0.04
    return { ...p, left: p.left + dx, right: p.right + dx }
  })
  const fit = accepted(samples, 760, 2000, 2)
  expect(fit.before).toBeGreaterThan(0.06)
  expect(fit.after).toBeLessThan(0.02)
  expect(Math.abs(fit.offsets[100] - fit.offsets[800])).toBeLessThan(1)
  expect(fit.offsets[1900]).toBeLessThan(-30)
})

it('keeps a single shot, straight pair or unverified second segment unchanged', () => {
  expect(fitCenterline(curve(1), 760, 1000, 1).reason).toContain('分割撮影の対象外')
  expect(fitCenterline(curve(2, 0), 760, 2000, 2).reason).toContain('補正不要')
  expect(fitCenterline(curve(2).slice(0, 23), 760, 2000, 2).reason).toContain('輪郭検出不足')
})

it('rejects straight, missing, implausible and discontinuous outlines', () => {
  expect(fitCenterline(curve(3, 1), 760, 3000, 3).reason).toContain('補正不要')
  expect(fitCenterline(curve(3).slice(20), 760, 3000, 3).reason).toContain('輪郭検出不足')
  expect(fitCenterline(curve(3, 80), 760, 3000, 3).reason).toContain('安全上限超過')
  const jump = curve(3).map(p => p.segment === 1 ? { ...p, left: p.left + 40, right: p.right + 40 } : p)
  expect(fitCenterline(jump, 760, 3000, 3).reason).toContain('中心線が不連続')
})
