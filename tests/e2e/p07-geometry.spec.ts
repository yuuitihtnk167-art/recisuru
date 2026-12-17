import { expect, test } from '@playwright/test'
import { installLongGeometryCamera } from './longGeometryCamera'

test('分割撮影では台形の注意中も撮影でき、両側を補正して文字を残す', async ({ page }) => {
  await page.addInitScript(installLongGeometryCamera)
  await page.goto('/?p07=capture&diagnostics=1')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('スマートフォンの下側を紙に近づけて')
  await expect(page.getByRole('button', { name: '撮影', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了', exact: true }).click()
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText(/区間 [12] 透視補正あり/)).toHaveCount(2)
  await expect(page.getByText(/継ぎ目 1 自動候補/)).toBeVisible()
  const result = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
  const report = await result.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    const mark = (i: number) => pixels[i] - pixels[i + 1] > 90 && pixels[i + 2] - pixels[i + 1] > 60
    const background = (i: number) => pixels[i] < 70 && pixels[i + 2] - pixels[i] > 30 && pixels[i + 1] > 30
    let backgrounds = 0
    const bands = [0, 0]
    const previous = [false, false]
    const paperWidths: number[] = []
    const marksBounds = { left: width, right: 0, top: height, bottom: 0 }
    for (let y = 0; y < height; y++) {
      const marks = [0, 0]
      let first = -1, last = -1
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        if (mark(i)) {
          marks[x < width / 2 ? 0 : 1]++
          marksBounds.left = Math.min(marksBounds.left, x)
          marksBounds.right = Math.max(marksBounds.right, x)
          marksBounds.top = Math.min(marksBounds.top, y)
          marksBounds.bottom = Math.max(marksBounds.bottom, y)
        }
        if (background(i)) backgrounds++
        if (pixels[i] > 200 && pixels[i + 1] > 200 && pixels[i + 2] > 200) {
          if (first < 0) first = x
          last = x
        }
      }
      for (const side of [0, 1]) {
        if (marks[side] > 5 && !previous[side]) bands[side]++
        previous[side] = marks[side] > 5
      }
      if (y > height * 0.1 && y < height * 0.9 && y % 31 === 0 && last > first) paperWidths.push(last - first)
    }
    return { bands, marksBounds, backgroundShare: backgrounds / (width * height), spread: (Math.max(...paperWidths) - Math.min(...paperWidths)) / width }
  })
  expect(report.bands).toEqual([6, 6])
  expect(report.backgroundShare).toBeLessThan(0.14)
  expect(report.spread).toBeLessThan(0.04)
  await page.getByRole('button', { name: '仕上がりを調整', exact: true }).click()
  await expect(page.getByRole('button', { name: '右辺', exact: true })).toBeVisible()
  const frame = await page.locator('.p07-rect-mask').evaluate(svg => {
    const rect = svg.querySelector('rect')!
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(name => Number(rect.getAttribute(name)))
    const [, , width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number)
    return { x, y, w, h, width, height }
  })
  expect(frame.x).toBeGreaterThan(0)
  expect(frame.y).toBeGreaterThan(0)
  expect(frame.x + frame.w).toBeLessThan(frame.width)
  expect(frame.y + frame.h).toBeLessThan(frame.height)
  expect(frame.x).toBeLessThan(report.marksBounds.left)
  expect(frame.y).toBeLessThan(report.marksBounds.top)
  expect(frame.x + frame.w).toBeGreaterThan(report.marksBounds.right)
  expect(frame.y + frame.h).toBeGreaterThan(report.marksBounds.bottom)
})

test('補正範囲を超える台形でも撮影でき、合成と切り抜きを自動採用しない', async ({ page }) => {
  await page.addInitScript(installLongGeometryCamera, true)
  await page.goto('/?p07=capture&diagnostics=1')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('撮影できます。')
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了', exact: true }).click()
  await expect(page.getByRole('button', { name: 'レシート全体を確認', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('紙端や傾きが不確かな区間')
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText(/透視補正あり/)).toHaveCount(0)
  await page.getByText('撮影した区間を確認', { exact: true }).click()
  for (const index of [1, 2]) {
    const source = page.getByRole('img', { name: `区間 ${index} の撮影画像` }).locator('canvas')
    await expect(source).toHaveAttribute('width', '480')
    await expect(source).toHaveAttribute('height', '640')
  }
})
