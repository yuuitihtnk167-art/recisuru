import { expect, test } from '@playwright/test'
import { installLongReceiptCamera, installPaperWidthCamera } from './p10Camera'

for (const width of [58, 80] as const) {
  test(`${width} mm相当の薄い印字に影が重なっても既知の重なりを照合する`, async ({ page }) => {
    await page.addInitScript(installPaperWidthCamera, width)
    await page.goto('/?view=capture&diagnostics=1')
    await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
    await page.getByRole('button', { name: '撮影', exact: true }).click()
    await page.getByRole('button', { name: '撮影を続ける', exact: true }).click()
    await expect(page.locator('.p07-overlap')).toHaveAttribute('style', /height:\s*25%/)
    await page.getByRole('button', { name: '撮影', exact: true }).click()
    await page.getByRole('button', { name: '撮影を完了', exact: true }).click()
    await page.getByText('検証記録', { exact: true }).click()
    await expect(page.getByText(/継ぎ目 1 自動候補 25%/)).toBeVisible()
    const result = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
    const marks = await result.evaluate((canvas: HTMLCanvasElement) => {
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let count = 0, previous = false
      for (let y = 0; y < canvas.height; y++) {
        let hits = 0
        for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4
          if (pixels[i] - pixels[i + 1] > 65 && pixels[i + 2] - pixels[i + 1] > 40) hits++
        }
        if (hits > 4 && !previous) count++
        previous = hits > 4
      }
      return count
    })
    expect(marks).toBe(5)
  })
}

test('画像の上限を超える長尺を共通画面で切り抜き、印字を連続画像に保存する', async ({ page }) => {
  await page.addInitScript(installLongReceiptCamera)
  await page.goto('/?view=capture&diagnostics=1')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  for (let i = 1; i <= 6; i++) {
    await page.getByRole('button', { name: '撮影', exact: true }).click()
    await page.getByRole('button', { name: i === 6 ? '撮影を完了' : '撮影を続ける', exact: true }).click()
  }
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText('自動', { exact: true })).toHaveCount(5)
  await expect(page.getByText(/確認画面では縮小表示/)).toBeVisible()
  const preview = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
  const before = Number(await preview.getAttribute('width'))
  await page.getByRole('button', { name: '仕上がりを調整', exact: true }).click()
  await page.getByRole('button', { name: '左辺', exact: true }).press('ArrowRight')
  await page.getByRole('button', { name: '上辺', exact: true }).press('ArrowDown')
  await page.getByRole('button', { name: '仕上がりを確認', exact: true }).click()
  expect(Number(await preview.getAttribute('width'))).toBeLessThan(before)
  await page.getByRole('button', { name: 'レシートを保存', exact: true }).click()
  await expect(page.getByRole('img', { name: '閲覧用レシート 1', exact: true })).toBeVisible()
  const output = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open('recisuru', 1)
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
    })
    const read = <T,>(query: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      query.onsuccess = () => resolve(query.result)
      query.onerror = () => reject(query.error)
    })
    const tx = db.transaction(['imageVersions', 'imageAssets'])
    const [version] = await read(tx.objectStore('imageVersions').getAll())
    const images = await Promise.all((version.displayAssetIds as string[]).map((id) =>
      read(tx.objectStore('imageAssets').get([version.datasetId, id]))))
    db.close()
    const positions: number[] = []
    let previous = false, yOffset = 0
    for (const image of images) {
      const bitmap = await createImageBitmap(image.blob)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      for (let y = 0; y < canvas.height; y++) {
        let red = 0
        for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4
          if (pixels[i] - pixels[i + 1] > 110 && pixels[i + 2] - pixels[i + 1] > 65) red++
        }
        const marked = red >= 12
        if (marked && !previous) positions.push(yOffset + y)
        previous = marked
      }
      yOffset += canvas.height
      bitmap.close()
      canvas.width = canvas.height = 1
    }
    return { positions, sizes: images.map(({ width, height }) => [width, height]), height: yOffset, records: version.displayDimensions }
  })
  expect(output.height).toBeGreaterThan(8192)
  expect(output.sizes.length).toBeGreaterThanOrEqual(3)
  expect(output.sizes.every(([width, height]) => width === output.sizes[0][0] && height <= 4096)).toBe(true)
  expect(output.records).toEqual(output.sizes.map(([width, height]) => ({ width, height })))
  expect(output.positions).toHaveLength(7)
  expect(output.positions[0] / output.height).toBeLessThan(0.03)
  expect(output.positions.at(-1)! / output.height).toBeGreaterThan(0.97)
  await page.reload()
  await page.locator('.receipt-viewer').scrollIntoViewIfNeeded()
  // The last page is loaded as the viewport approaches its reserved area.
  await page.locator('.receipt-asset').last().scrollIntoViewIfNeeded()
  await expect(page.getByRole('img', { name: `閲覧用レシート ${output.sizes.length}`, exact: true })).toBeVisible()
})
