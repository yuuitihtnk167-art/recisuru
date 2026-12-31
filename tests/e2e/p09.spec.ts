import { expect, test } from '@playwright/test'
import { installLongGeometryCamera } from './longGeometryCamera'
import { register, snapshot } from './p08Fixture'

function installShortCamera() {
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 640
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#27313a'
  ctx.fillRect(0, 0, 480, 640)
  ctx.fillStyle = '#fff'
  ctx.fillRect(110, 101, 260, 433)
  ctx.font = '20px sans-serif'
  ctx.fillStyle = '#1c2025'
  ctx.fillText('COFFEE SHOP', 132, 149)
  for (let y = 190; y < 479; y += 37) ctx.fillText(`TEA   ${y} JPY`, 135, y)
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
    const frame = document.createElement('canvas')
    frame.width = canvas.width
    frame.height = canvas.height
    const video = frame.getContext('2d')!
    const stream = frame.captureStream(0)
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
    const timer = setInterval(() => {
      if (track.readyState === 'ended') clearInterval(timer)
      else {
        video.drawImage(canvas, 0, 0)
        track.requestFrame()
      }
    }, 60)
    return stream
  } })
}

test('オフライン起動後も短尺の撮影原本と調整後の画像を保存し、一覧から同じレシートを開く', async ({ page, context }) => {
  await page.addInitScript(installShortCamera)
  await page.goto('/')
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('link', { name: 'レシートを撮影', exact: true }).click()
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  const original = page.getByRole('img', { name: '撮影した候補画像', exact: true }).locator('canvas')
  const hash = await original.evaluate(async (canvas: HTMLCanvasElement) => {
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error('no PNG'))))
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
    return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  })
  await page.getByRole('button', { name: '撮影を完了', exact: true }).click()
  await page.getByRole('button', { name: '仕上がりを調整', exact: true }).click()
  await page.getByRole('button', { name: '上辺', exact: true }).press('ArrowDown')
  await page.getByRole('button', { name: '仕上がりを確認', exact: true }).click()
  const expectedHeight = await page.getByRole('img', { name: 'レシートの仕上がり', exact: true }).locator('canvas').getAttribute('height')
  await page.getByRole('button', { name: 'レシートを保存', exact: true }).click()
  await expect(page).toHaveURL(/\?view=receipts$/)
  await expect(page.locator('.receipt-card').first()).toContainText('保存しました')
  await page.locator('.receipt-card').first().click()
  await expect(page.getByRole('heading', { name: 'レシート詳細', exact: true })).toBeVisible()
  const url = page.url()
  const stored = await snapshot(page)
  expect(stored.receipts).toHaveLength(1)
  expect(stored.versions[0]).toMatchObject({ recipe: { kind: 'capture', finish: { scale: 1 }, seams: [] } })
  expect(stored.assets).toContainEqual(expect.objectContaining({ role: 'original', width: 480, height: 640, sha: hash }))
  await page.reload()
  await expect(page.getByRole('img', { name: '閲覧用レシート', exact: true })).toHaveAttribute('height', expectedHeight!)
  await page.getByRole('button', { name: '原本', exact: true }).click()
  await expect(page.getByRole('img', { name: '原本 1', exact: true })).toHaveAttribute('height', '640')
  await page.getByRole('button', { name: '一覧に戻る', exact: true }).click()
  await page.getByRole('button', { name: /店舗名未入力/ }).click()
  expect(page.url()).toBe(url)
})

test('長尺の保存失敗後に仕上がりを保持し、再試行で区間順どおり原本を保存する', async ({ page }) => {
  await page.addInitScript(installLongGeometryCamera)
  await page.goto('/?view=receipts')
  await register(page, '既存の保存済みレシート', 'short', '2026-12-01')
  await page.getByRole('button', { name: '一覧に戻る', exact: true }).click()
  const existing = await snapshot(page)
  await page.getByRole('link', { name: 'レシートを撮影', exact: true }).click()
  await page.getByRole('button', { name: 'カメラを開く', exact: true }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を続ける', exact: true }).click()
  await page.getByRole('button', { name: '撮影', exact: true }).click()
  await page.getByRole('button', { name: '撮影を完了', exact: true }).click()
  const composed = page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
  const height = await composed.getAttribute('height')
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'imageVersions') {
        IDBObjectStore.prototype.add = add
        throw new DOMException('容量不足の試験', 'QuotaExceededError')
      }
      return add.apply(this, args)
    }
  })
  const save = page.getByRole('button', { name: 'レシートを保存', exact: true })
  await save.click()
  await expect(page.getByRole('alert')).toContainText('保存できませんでした')
  await expect(composed).toHaveAttribute('height', height!)
  expect(await snapshot(page)).toEqual(existing)
  await save.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(page).toHaveURL(/\?view=receipts$/)
  await expect(page.locator('.receipt-card').first()).toContainText('保存しました')
  await page.locator('.receipt-card').first().click()
  await expect(page.getByRole('heading', { name: 'レシート詳細', exact: true })).toBeVisible()
  await expect(page.getByRole('img', { name: '閲覧用レシート', exact: true })).toHaveAttribute('height', height!)
  const after = await snapshot(page)
  const captured = after.versions.find((version) => (version as { recipe?: { kind: string } }).recipe?.kind === 'capture')
  expect(captured).toMatchObject({ sourceAssetIds: [expect.any(String), expect.any(String)], recipe: { seams: [expect.any(Object)] } })
  expect(after.receipts).toHaveLength(2)
  await page.getByRole('button', { name: '原本', exact: true }).click()
  await expect(page.getByRole('img', { name: '原本 1', exact: true })).toBeVisible()
  await page.getByLabel('原本の区間').selectOption('1')
  await expect(page.getByRole('img', { name: '原本 2', exact: true })).toBeVisible()
})

test('保存確定後の一覧読込失敗は再保存せず回復し、通知が消えた後の戻るでホームに移る', async ({ page }) => {
  await page.addInitScript(installShortCamera)
  await page.goto('/?view=receipts')
  await register(page, '購入日あり', 'short', '2026-12-01')
  await page.getByRole('button', { name: '一覧に戻る', exact: true }).click()
  await page.getByRole('link', { name: 'レシートを撮影' }).click()
  for (const name of ['カメラを開く', '撮影', '撮影を完了']) {
    await page.getByRole('button', { name, exact: true }).click()
  }
  await page.evaluate(() => {
    const getAll = IDBIndex.prototype.getAll
    IDBIndex.prototype.getAll = function () {
      IDBIndex.prototype.getAll = getAll
      throw new Error('一覧の取得失敗')
    }
  })
  await page.getByRole('button', { name: 'レシートを保存' }).click()
  await expect(page.getByRole('alert')).toContainText('保存は完了しました')
  const before = await snapshot(page)
  expect(before.receipts).toHaveLength(2)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await page.getByText('再読み込み', { exact: true }).click()
  const first = page.locator('.receipt-card').first()
  await expect(first.getByText('保存しました')).toBeInViewport()
  await expect(page.getByText('保存しました')).toHaveCount(0, { timeout: 6000 })
  await expect(first).toContainText('購入日未入力')
  expect(await snapshot(page)).toEqual(before)
  for (const order of ['oldest', 'newest', 'saved']) {
    await page.getByLabel('並び順').selectOption(order)
    await expect(first).toContainText(order === 'saved' ? '購入日未入力' : '購入日あり')
  }
  await page.goBack()
  await expect(page).toHaveURL('/')
})

test('通常撮影で登録要求成功後にトランザクションが中断しても一覧には戻らない', async ({ page }) => {
  await page.addInitScript(installShortCamera)
  await page.goto('/?view=capture')
  for (const name of ['カメラを開く', '撮影', '撮影を完了']) {
    await page.getByRole('button', { name, exact: true }).click()
  }
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      const result = add.apply(this, args)
      if (this.name === 'receipts') {
        IDBObjectStore.prototype.add = add
        result.addEventListener('success', () => this.transaction.abort())
      }
      return result
    }
  })
  const save = page.getByRole('button', { name: 'レシートを保存' })
  await save.click()
  await expect(page.getByRole('alert')).toContainText('保存できませんでした')
  await expect(page).toHaveURL(/view=capture/)
  await expect(save).toBeEnabled()
  expect((await snapshot(page)).receipts).toHaveLength(0)
  await save.click()
  await expect(page.locator('.receipt-card').first()).toContainText('保存しました')
  expect((await snapshot(page)).receipts).toHaveLength(1)
})
