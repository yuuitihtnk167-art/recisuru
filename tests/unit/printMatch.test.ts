import { expect, test } from 'vitest'
import { consensus, matchPrint } from '../../src/prototype/p07/printMatch'
import { printPlacement, rebaseSeamAdjustment, neutralPose } from '../../src/prototype/p07/images'
import type { Shot } from '../../src/prototype/p07/images'

const points = Array.from({ length: 36 }, (_, i) => {
  const u = 38 + i % 6 * 25, v = 10 + Math.floor(i / 6) * 15
  return { u, v, x: 0.94 * u - 0.03 * v + 7, y: 0.03 * u + 0.94 * v + 270 }
})

test('印字から移動・回転・尺度を復元し、誤対応を除く', () => {
  const wrong = points.slice(0, 15).map((p, i) => ({ ...p, x: p.x + i * 5, y: p.y - 17 }))
  const model = consensus([...wrong, ...points])!
  expect(model.reliable).toBe(true)
  expect(model.count).toBe(36)
  expect(model.a).toBeCloseTo(0.94)
  expect(model.b).toBeCloseTo(0.03)
  expect(model.tx).toBeCloseTo(7)
  expect(model.ty).toBeCloseTo(270)
})

test('反復行の二重候補、単一行、無地を自動採用しない', () => {
  expect(consensus([...points, ...points.map(p => ({ ...p, y: p.y - 30 }))])?.reliable).toBeFalsy()
  expect(consensus(points.map(p => ({ ...p, v: 1, y: 280 })))?.reliable).toBeFalsy()
  const blank = { width: 120, height: 180, pixels: new Uint8Array(21600), detail: new Uint8Array(86400) }
  expect(matchPrint(blank, blank).model).toBeUndefined()
})

test('異なる紙幅を補い、先行画像の倍率を後続に一度だけ反映する', () => {
  const shot = { image: { width: 1080, height: 1920 }, guideWidth: 777.6, crop: { width: 1, height: 1 } } as Shot
  const other = { ...shot, paperWidth: 630 }
  const image = { width: 216, height: 384, pixels: new Uint8Array(), detail: new Uint8Array() }
  const model = { ...consensus(points)!, a: 1, b: 0, tx: 0, ty: 288 }
  const pose = printPlacement(shot, other, image, image, model)
  // The stored fraction refers to the unscaled pivot, not the transformed top.
  expect(pose.fraction - 0.08 * (1 - pose.scale)).toBeCloseTo(0.25)
  expect(pose.scale).toBeCloseTo(700 / 777.6)
  expect(pose.x).toBeCloseTo(0)
  const next = rebaseSeamAdjustment(shot, other, pose, neutralPose, { ...neutralPose, scale: 1.1 })
  expect(next.scale).toBeCloseTo(pose.scale * 1.1)
})
