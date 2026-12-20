import { expect, test } from '@playwright/test'
import { register, snapshot } from './p08Fixture'
import { installLongReceiptCamera } from './p10Camera'
import type { Receipt } from '../../src/receipts/storage'
import { createHash } from 'node:crypto'

test('画像の大半を占める短尺も四辺を合わせ、手動調整を開き直しても保持する', async ({ page }) => {
  await page.goto('/?view=import')
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 520
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#223344'
    ctx.fillRect(0, 0, 320, 520)
    ctx.fillStyle = 'white'
    ctx.fillRect(10, 12, 300, 496)
    ctx.fillStyle = 'black'
    ctx.fillText('ITEM 100', 11, 24)
    ctx.fillText('END', 280, 506)
    return canvas.toDataURL().split(',')[1]
  })
  await page.locator('input[type=file]').setInputFiles({
    name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  })
  const adjust = page.getByText('仕上がりを調整')
  await adjust.click()
  const rect = page.locator('.p07-rect-mask rect')
  await expect(rect).toHaveAttribute('x', '7')
  await expect(rect).toHaveAttribute('y', '9')
  await expect(rect).toHaveAttribute('width', '306')
  await expect(rect).toHaveAttribute('height', '502')
  await page.getByRole('button', { name: '左辺' }).press('ArrowLeft')
  const left = await rect.getAttribute('x')
  expect(Number(left)).toBeLessThan(7)
  await page.getByText('仕上がりを確認').click()
  await adjust.click()
  await expect(rect).toHaveAttribute('x', left!)
})

for (const format of ['jpeg', 'png', 'webp']) {
  test(`${format}を1枚選び、回転して保存しても原本は同じバイト列`, async ({ page }) => {
    await page.goto('/')
    await page.getByText('画像を取り込む').click()
    const mimeType = 'image/' + format
    const buffer = Buffer.from(await page.evaluate(type => {
      const c = document.createElement('canvas')
      c.width = 260
      c.height = 470
      const ctx = c.getContext('2d')!
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = 'black'
      ctx.fillText('ITEM 123', 40, 80)
      return c.toDataURL(type).split(',')[1]
    }, mimeType), 'base64')
    const picker = page.locator('input[type=file]')
    await picker.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') })
    await expect(page.getByRole('alert')).toBeVisible()
    expect(await page.evaluate(async () => (await indexedDB.databases()).some(db => db.name === 'recisuru'))).toBe(false)
    const file = { name: 'test.' + format, mimeType, buffer }
    await picker.setInputFiles(file)
    await page.getByText('右に90度回転').click()
    await picker.setInputFiles({ name: 'wrong.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('<svg/>') })
    await expect(page.getByRole('alert')).toBeVisible()
    const preview = page.getByRole('img', { name: '編集後のプレビュー' }).locator('canvas')
    await expect(preview).toHaveAttribute('width', '470')
    await page.getByText('保存せず戻る').click()
    await expect(page.getByText('レシートはまだありません。')).toBeVisible()
    await page.getByText('画像を取り込む').click()
    await picker.setInputFiles(file)
    await page.getByText('右に90度回転').click()
    await page.getByText('レシートを保存').click()
    await expect(page.getByRole('link', { name: '画像を編集' })).toBeVisible()
    await page.reload()
    const saved = await snapshot(page)
    expect(saved.receipts).toHaveLength(1)
    const [id] = (saved.receipts[0] as Receipt).originalAssetIds
    expect(saved.assets.find(a => a.assetId === id)?.sha).toBe(createHash('sha256').update(buffer).digest('hex'))
    await page.getByText('画像を編集').click()
    await expect(preview).toHaveAttribute('width', '470')
    await page.getByText('原本から調整').click()
    await expect(preview).toHaveAttribute('width', '260')
  })
}

test('再編集の取消、90度回転、原本への復帰、現在版と直前版を保持する', async ({ page }) => {
  await page.goto('/?view=receipts')
  await register(page, '画像版テスト', 'short', '2026-12-13', '321')
  const first = await snapshot(page)
  const id = (first.receipts[0] as Receipt).originalAssetIds[0]
  const original = first.assets.find(a => a.assetId === id)
  const edit = page.getByRole('link', { name: '画像を編集' })
  const rotate = page.getByRole('button', { name: '右に90度回転' })
  const save = page.getByRole('button', { name: 'レシートを保存' })
  const preview = page.getByRole('img', { name: '編集後のプレビュー' }).locator('canvas')
  await edit.click()
  await rotate.click()
  await page.getByText('保存せず戻る').click()
  await expect(edit).toBeVisible()
  expect(await snapshot(page)).toEqual(first)
  await edit.click()
  await rotate.click()
  await expect(preview).toHaveAttribute('height', '480')
  await save.click()
  await expect(edit).toBeVisible()
  const second = await snapshot(page)
  expect(second.versions).toHaveLength(2)
  await edit.click()
  await expect(preview).toHaveAttribute('height', '480')
  await page.getByRole('button', { name: '原本から調整' }).click()
  await expect(preview).toHaveAttribute('width', '500')
  await page.getByText('仕上がりを調整').click()
  await page.getByRole('button', { name: '左辺' }).press('ArrowRight')
  await page.getByText('仕上がりを確認').click()
  await expect(preview).toHaveAttribute('width', '496')
  await save.click()
  await expect(edit).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: '画像版テスト' })).toBeVisible()
  const third = await snapshot(page)
  const current = third.receipts[0] as Receipt
  expect(third.receipts).toHaveLength(1)
  expect(current.totalYen).toBe(321)
  expect(current.previousImageVersionId).toBe((second.receipts[0] as Receipt).currentImageVersionId)
  expect(third.versions).toHaveLength(2)
  expect(third.assets).toHaveLength(5)
  expect(third.assets.find(a => a.assetId === id)).toEqual(original)
})

test('画像更新中の中断と別タブ競合は確定済みの画像と原本を変えない', async ({ page, context }) => {
  await page.goto('/?view=receipts')
  await register(page, '競合検証')
  const prior = await snapshot(page)
  await page.getByText('画像を編集').click()
  const other = await context.newPage()
  await other.goto(page.url())
  await other.getByText('右に90度回転').click()
  await page.bringToFront()
  await page.getByText('右に90度回転').click()
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'receipts') {
        IDBObjectStore.prototype.put = put
        this.transaction.abort()
      }
      return put.apply(this, args)
    }
  })
  await page.getByText('レシートを保存').click()
  await expect(page.getByRole('alert')).toContainText('保存できませんでした')
  expect(await snapshot(page)).toEqual(prior)
  await page.getByText('レシートを保存').click()
  await expect(page.getByRole('link', { name: '画像を編集' })).toBeVisible()
  const saved = await snapshot(page)
  expect(saved.versions).toHaveLength(2)
  await other.bringToFront()
  await other.getByText('レシートを保存').click()
  await expect(other.getByRole('alert')).toContainText('別のタブ')
  expect(await snapshot(page)).toEqual(saved)
})

test('長尺の原本3枚と保存した継ぎ目を再利用する', async ({ page }) => {
  await page.addInitScript(installLongReceiptCamera)
  await page.goto('/?view=capture')
  await page.getByText('カメラを開く').click()
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: '撮影', exact: true }).click()
    await page.getByText(i < 2 ? '撮影を続ける' : '撮影を完了').click()
  }
  const size = await page.getByRole('img', { name: '合成結果', exact: true }).locator('canvas')
    .evaluate((c: HTMLCanvasElement) => [c.width,c.height])
  await page.getByText('レシートを保存').click()
  await page.getByText('画像を編集').click()
  const before = await snapshot(page)
  await page.getByText('原本から調整').click()
  await expect(page.getByRole('status')).toContainText('原本から作り直しました')
  const canvas = page.getByRole('img', { name: '編集後のプレビュー' }).locator('canvas')
  await expect(canvas).toHaveAttribute('width', String(size[0]))
  await expect(canvas).toHaveAttribute('height', String(size[1]))
  await page.getByText('レシートを保存').click()
  await expect(page.getByRole('link', { name: '画像を編集' })).toBeVisible()
  const after = await snapshot(page)
  const originals = (before.receipts[0] as Receipt).originalAssetIds
  expect(originals).toHaveLength(3)
  for (const id of originals) expect(after.assets.find(a => a.assetId === id)).toEqual(before.assets.find(a => a.assetId === id))
})
