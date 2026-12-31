import { expect, test } from '@playwright/test'
import { installLongReceiptCamera, installPaperWidthCamera } from './p10Camera'

test('紙端のない3区間で印字の倍率・回転を補い、継ぎ目の調整と原本保存を維持する', async ({ page }) => {
  await page.addInitScript(() => {
    const sheet = document.createElement('canvas')
    sheet.width = 720
    sheet.height = 2600
    const paper = sheet.getContext('2d')!
    paper.fillStyle = '#eee'
    paper.fillRect(0, 0, 720, 2600)
    paper.fillStyle = '#292929'
    paper.font = '20px monospace'
    for (let y = 24, i = 0; y < 2600; i++, y += 26 + i * 13 % 17) {
      paper.fillText(`${i} ITEM ${i * 337 % 9317}  ${i * 157 % 717}`, 181 + i * 7 % 19, y)
      paper.fillText(String(100 + i * 317 % 733), 471, y)
    }
    paper.fillStyle = '#c20a86'
    for (const y of [154, 839, 1546, 2240]) paper.fillRect(176, y, 25, 8)
    let index = 0
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 540
      canvas.height = 960
      const ctx = canvas.getContext('2d')!
      const i = index++
      const stream = canvas.captureStream(0)
      const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
      const timer = setInterval(() => {
        if (track.readyState === 'ended') return clearInterval(timer)
        ctx.setTransform(1, 0, 0, 1, 270, 480)
        ctx.rotate([0, 0.018, -0.008][i])
        const scale = [1, 1.06, 1.02][i]
        ctx.scale(scale, scale)
        ctx.drawImage(sheet, -360 + i * 7, -530 - i * 660)
        track.requestFrame()
      }, 80)
      return stream
    } })
  })
  await page.goto('/?view=capture&diagnostics=1')
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: '撮影', exact: true }).click()
    await page.getByRole('button', { name: i < 2 ? '撮影を続ける' : '撮影を完了' }).click()
  }
  await page.getByText('検証記録', { exact: true }).click()
  await expect(page.getByText(/印字照合 [12] 印字で整列/)).toHaveCount(2)
  await expect(page.getByText('自動', { exact: true })).toHaveCount(2)
  const marks = await page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const rows: number[] = []
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const j = (y * c.width + x) * 4
        if (data[j] - data[j + 1] > 100 && data[j + 2] - data[j + 1] > 70) {
          if (!rows.length || rows.at(-1)! + 12 < y) rows.push(y)
          break
        }
      }
    }
    return rows
  })
  expect(marks).toHaveLength(4)
  expect(Math.abs(marks[3] - marks[0] - 2086)).toBeLessThan(30)
  await page.getByRole('button', { name: '区間 2 と 3 を調整' }).click()
  await expect(page.getByRole('img', { name: '前の区間の下端' })).toBeVisible()
  await page.getByRole('button', { name: '継ぎ目一覧に戻る' }).click()
  await page.getByRole('button', { name: 'レシートを保存', exact: true }).click()
  await page.locator('.receipt-card').first().click()
  await expect(page.getByRole('img', { name: '閲覧用レシート', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '原本', exact: true }).click()
  await expect(page.getByLabel('原本の区間').locator('option')).toHaveCount(3)
})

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
  await expect(page.getByText(/区間 6 合成前.*合成後.*継ぎ目クリップ/)).toBeVisible()
  await expect(page.getByText(/区間 6 下帯[1-5] 位置.*明暗差.*上限/)).toHaveCount(5)
  await expect(page.getByText(/区間 6 左右端/)).toBeVisible()
  await expect(page.getByText(/確認画面では縮小表示/)).toBeVisible()
  const preview = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
  const before = Number(await preview.getAttribute('width'))
  await page.getByRole('button', { name: '仕上がりを調整', exact: true }).click()
  await page.getByText('自動切り抜きの診断', { exact: true }).click()
  await expect(page.getByText(/^[左右上下]辺 (不)?採用/)).toHaveCount(4)
  await page.getByRole('button', { name: '左辺', exact: true }).press('ArrowRight')
  await page.getByRole('button', { name: '上辺', exact: true }).press('ArrowDown')
  await page.getByRole('button', { name: '仕上がりを確認', exact: true }).click()
  expect(Number(await preview.getAttribute('width'))).toBeLessThan(before)
  await page.getByRole('button', { name: 'レシートを保存', exact: true }).click()
  await page.locator('.receipt-card').first().click()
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
