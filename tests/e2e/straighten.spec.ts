import { expect, test, type Page } from '@playwright/test'
import { installLongReceiptCamera } from './p10Camera'
import { snapshot } from './p08Fixture'
import type { Receipt } from '../../src/receipts/storage'

async function openCurve(page: Page, count: number, curved: Parameters<typeof installLongReceiptCamera>[0] = true, diagnostics = true) {
  await page.addInitScript(installLongReceiptCamera, curved)
  await page.goto(diagnostics ? '/?view=capture&diagnostics=1' : '/?view=capture')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('カメラを開く').click()
  for (let i = 0; i < count; i++) {
    await button('撮影').click()
    await button(i < count - 1 ? '撮影を続ける' : '撮影を完了').click()
  }
  await page.getByText('印字を照合しています…').waitFor({ state: 'hidden' })
  if (await button('レシート全体を確認').isVisible()) await button('レシート全体を確認').click()
  if (diagnostics) await button('仕上がりを調整').click()
  return button
}

for (const [count, mode] of [[3, false], [2, false], [2, 'faint']] as const) {
  test(`${mode ? '輪郭不足' : '直線'}の${count}区間は補正せず切り抜き調整を維持する`, async ({ page }) => {
    await openCurve(page, count, mode)
    await page.getByRole('button', {name: '左辺'}).press('ArrowRight')
    const rect = page.locator('.p07-rect-mask rect')
    const x = await rect.getAttribute('x')
    await expect(page.getByRole('button', {name: /直線化補正/})).toHaveCount(0)
    await expect(page.getByText(mode ? /不採用・紙幅の推定が不安定/ : /不採用・補正不要/)).toBeVisible()
    await expect(rect).toHaveAttribute('x', x!)
  })
}

for (const count of [2, 3, 4, 5]) {
  test(`${count}区間の実画像の左右端を計測して直線化を確認する`, async ({ page }) => {
    await openCurve(page, count, count === 2 ? 'right' : true)
    const measure = () => page.getByRole('img', { name: '調整前の画像' }).locator('canvas')
      .evaluate((canvas: HTMLCanvasElement) => {
        const { width, height } = canvas
        const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
        const centers: number[] = [], widths: number[] = []
        for (let y = 120; y < height - 120; y += 20) {
          const dark = (x: number) => data[(y * width + x) * 4] < 115
          let l = 0, r = width - 1
          while (l < width / 4 && !dark(l)) l++
          while (l < width / 4 && dark(l)) l++
          while (r > width * 0.75 && !dark(r)) r--
          while (r > width * 0.75 && dark(r)) r--
          if (r - l < width * 0.8) continue
          centers.push((l + r) / 2)
          widths.push(r - l)
        }
        // Trim only white padding. A translated row must retain every ink pixel in order.
        const rows: number[] = []
        for (let y = 0; y < height; y++) {
          let start = y * width * 4, end = start + width * 4
          const white = (i: number) => data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255
          while (start < end && white(start)) start += 4
          while (start < end && white(end - 4)) end -= 4
          let hash = 1
          for (let i = start; i < end; i++) hash = Math.imul(hash ^ data[i], 16777619)
          rows.push(hash)
        }
        return { rows, widths, drift: (Math.max(...centers) - Math.min(...centers)) / 718 }
      })
    const toggle = page.getByRole('button', { name: /直線化補正/ })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await toggle.click()
    await expect(page.getByText(/直線化補正 OFF・中心線の推定振れ幅/)).toBeVisible()
    const before = await measure()
    await page.context().setOffline(true)
    await page.getByRole('button', { name: /直線化補正/ }).click()
    const after = await measure()
    expect(after.widths.length).toBeGreaterThan(count === 2 ? 120 : 150)
    expect(after.widths).toEqual(before.widths)
    expect(after.rows).toEqual(before.rows)
    if (count === 2) expect(before.drift).toBeGreaterThan(0.02)
    expect(after.drift).toBeLessThan(before.drift)
    expect(after.drift).toBeLessThan(0.02)
  })
}

for (const count of [1, 2, 3, 4, 5, 6]) {
  test(`通常画面で${count}区間を撮影し、調整なしで保存・再表示する`, async ({ page }) => {
    const button = await openCurve(page, count, count === 2 ? 'right' : true, false)
    const preview = page.getByRole('img', { name: count === 1 ? 'レシートの仕上がり' : '合成結果', exact: true })
    const size = await preview.locator('canvas').evaluate((c: HTMLCanvasElement) => [c.width, c.height])
    await button('レシートを保存').click()
    await page.locator('.receipt-card').first().click()
    await page.getByText('画像を編集').waitFor()
    const saved = await snapshot(page)
    expect((saved.receipts[0] as Receipt).originalAssetIds).toHaveLength(count)
    await page.reload()
    await page.getByText('画像を編集').click()
    const reopened = page.getByRole('img', { name: '編集後のプレビュー' }).locator('canvas')
    expect(await reopened.evaluate((c: HTMLCanvasElement) => [c.width, c.height])).toEqual(size)
    await button('仕上がりを調整').click()
    await expect(page.getByRole('button', { name: /直線化補正/ })).toHaveCount(0)
    expect(await snapshot(page)).toEqual(saved)
  })
}

test('通常画面は自動適用後だけ解除・再適用でき、手動枠を維持する', async ({ page }) => {
  const button = await openCurve(page, 2, 'right', false)
  const result = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
  const width = Number(await result.getAttribute('width'))
  await button('仕上がりを調整').click()
  await expect(page.getByText(/（試験）|推定振れ幅/)).toHaveCount(0)
  const input = page.getByRole('img', { name: '調整前の画像' }).locator('canvas')
  await expect(input).toHaveAttribute('width', String(width))
  await button('左辺').press('ArrowRight')
  const rect = page.locator('.p07-rect-mask rect')
  const x = await rect.getAttribute('x')
  await button('直線化補正を解除').click()
  expect(Number(await input.getAttribute('width'))).toBeLessThan(width)
  await button('直線化補正を再適用').click()
  await expect(rect).toHaveAttribute('x', x!)
  await expect(input).toHaveAttribute('width', String(width))
})

test('解除した仕上がりを保存し、開き直しても再補正しない', async ({ page }) => {
  const button = await openCurve(page, 2, 'right', false)
  const preview = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
  const auto = Number(await preview.getAttribute('width'))
  await button('仕上がりを調整').click()
  await button('直線化補正を解除').click()
  await button('仕上がりを確認').click()
  const original = await preview.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  expect(Number(await preview.getAttribute('width'))).toBeLessThan(auto)
  await button('レシートを保存').click()
  await page.locator('.receipt-card').first().click()
  await page.getByText('画像を編集').waitFor()
  const saved = await snapshot(page)
  await page.getByText('画像を編集').click()
  const reopened = page.getByRole('img', { name: '編集後のプレビュー' }).locator('canvas')
  expect(await reopened.evaluate((c: HTMLCanvasElement) => c.toDataURL())).toBe(original)
  expect(await snapshot(page)).toEqual(saved)
})

for (const mode of [false, 'faint'] as const) {
  test(`通常画面で${mode ? '輪郭不足' : '直線'}なら直線化操作・診断を表示しない`, async ({ page }) => {
    const button = await openCurve(page, 2, mode, false)
    await button('仕上がりを調整').click()
    await expect(page.getByText(/直線化補正|推定振れ幅/)).toHaveCount(0)
  })
}

for (const count of [2, 6]) {
  test(`${count}区間の直線化を比較して保存し、原本から再編集する`, async ({ page }) => {
    const button = await openCurve(page, count, count === 2 ? 'right' : true)
    const toggle = page.getByRole('button', { name: /直線化補正/ })
    const pixels = () => page.getByRole('img', { name: '調整前の画像' }).locator('canvas')
      .evaluate((c: HTMLCanvasElement) => {
        const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
        return [c.width, c.height, data.reduce((hash, x) => Math.imul(hash ^ x, 16777619), 1)]
      })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    const before = await pixels()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    const after = await pixels()
    expect(after[0]).toBeGreaterThan(before[0])
    await toggle.click()
    expect(await pixels()).toEqual(before)
    await toggle.click()
    expect(await pixels()).toEqual(after)
    await button('仕上がりを確認').click()
    await button('レシートを保存').click()
    await page.locator('.receipt-card').first().click()
    await page.getByText('画像を編集').waitFor()
    const marks = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>(resolve => {
        const request = indexedDB.open('recisuru')
        request.onsuccess = () => resolve(request.result)
      })
      const tx = db.transaction(['imageAssets', 'imageVersions'])
      const read = <T,>(req: IDBRequest<T>) => new Promise<T>(resolve => { req.onsuccess = () => resolve(req.result) })
      const [version] = await read(tx.objectStore('imageVersions').getAll())
      const pages = await Promise.all(version.displayAssetIds.map((id: string) =>
        read(tx.objectStore('imageAssets').get([version.datasetId, id]))))
      db.close()
      const starts: number[] = []
      let top = 0, active = false
      for (const page of pages) {
        const bitmap = await createImageBitmap(page.blob)
        const c = document.createElement('canvas')
        c.width = bitmap.width
        c.height = bitmap.height
        const ctx = c.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        const data = ctx.getImageData(0, 0, c.width, c.height).data
        for (let y = 0; y < c.height; y++) {
          let red = 0
          for (let x = 0; x < c.width; x++) {
            const i = 4 * (y * c.width + x)
            if (data[i] - data[i + 1] > 110 && data[i + 2] - data[i + 1] > 65) red++
          }
          if (red >= 12 && !active) starts.push(y + top)
          active = red >= 12
        }
        top += c.height
        c.width = 1
      }
      return { starts, height: top, width: pages[0].width }
    })
    expect(marks.starts).toHaveLength(count === 2 ? 3 : 7)
    if (count === 6) expect(marks.height).toBeGreaterThan(8192)
    expect(Math.abs(marks.width * after[1] / marks.height - after[0])).toBeLessThan(2)
    await page.getByText('画像を編集').click()
    await button('原本から調整').waitFor()
    const saved = await snapshot(page)
    const receipt = saved.receipts[0] as Receipt
    expect(receipt.originalAssetIds).toHaveLength(count)
    expect((saved.versions[0] as { displayAssetIds: string[] }).displayAssetIds.length).toBeGreaterThanOrEqual(count === 2 ? 1 : 3)
    await button('仕上がりを調整').click()
    await expect(toggle).toHaveCount(0)
    await button('仕上がりを確認').click()
    expect(await snapshot(page)).toEqual(saved)
    await button('原本から調整').click()
    await button('仕上がりを調整').click()
    await button('直線化補正を解除').click()
    await button('直線化補正を再適用').click()
    await button('仕上がりを確認').click()
    await button('レシートを保存').click()
    await page.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
    await expect(page.getByText('画像を編集')).toBeVisible()
    const revised = await snapshot(page)
    for (const id of receipt.originalAssetIds) {
      expect(revised.assets.find(a => a.assetId === id)).toEqual(saved.assets.find(a => a.assetId === id))
    }
  })
}
