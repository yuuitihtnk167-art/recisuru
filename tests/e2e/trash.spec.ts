import { chromium, expect, test, type Page } from '@playwright/test'
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js'
import { readFile } from 'node:fs/promises'
import { register, snapshot } from './p08Fixture'
import type { Receipt } from '../../src/receipts/storage'

const list = '/?view=receipts'
const bin = list + '&trash=1'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function move(page: Page) {
  await button(page, 'レシートを削除').click()
  await button(page, 'ゴミ箱に移動').click()
  await expect(page.getByText('ゴミ箱に移動しました。')).toBeVisible()
}
async function openTrash(page: Page, merchant: string) {
  await page.getByRole('link', { name: 'ゴミ箱（1件）' }).click()
  await page.getByRole('button', { name: new RegExp(merchant) }).click()
  await expect(button(page, '元に戻す')).toBeVisible()
}
async function download(page: Page) {
  await page.goto('/?view=backup')
  const promise = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  const buffer = await readFile(await (await promise).path())
  const reader = new ZipReader(new BlobReader(new Blob([new Uint8Array(buffer)])), { useWebWorkers: false })
  try {
    const entries = await reader.getEntries()
    const first = entries[0]
    if (first.directory) throw Error()
    const data = JSON.parse(await first.getData(new TextWriter()))
    expect(entries).toHaveLength(data.imageAssets.length + 2)
    return { data, buffer }
  } finally { await reader.close() }
}
async function compare(page: Page, buffer: Buffer) {
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').setInputFiles({ buffer, name: 'before.zip', mimeType: 'application/zip' })
  await page.getByText('取り込み予定を確認').click()
  await expect(page.getByText(/新規追加予定/)).toBeVisible()
}

test('ごみ箱移動を取り消し、長尺の全画像をオフライン再起動後にも戻せる', async ({ baseURL }, testInfo) => {
  const path = testInfo.outputPath('trash-profile')
  const options = { channel: testInfo.project.use.channel, baseURL, viewport: { width: 320, height: 640 } }
  let context = await chromium.launchPersistentContext(path, options)
  let before: Awaited<ReturnType<typeof snapshot>>
  try {
    const page = context.pages()[0]
    await page.goto(list)
    await register(page, '架空の長尺', 'long', '2026-12-15', '1540')
    await page.evaluate(async () => { await navigator.serviceWorker.ready })
    before = await snapshot(page)
    await button(page, 'レシートを削除').click()
    const dialog = page.getByRole('dialog')
    for (const text of ['架空の長尺', '2026-12-15', '￥1,540']) await expect(dialog).toContainText(text)
    await button(page, 'キャンセル').click()
    expect(await snapshot(page)).toEqual(before)
    await move(page)
    await expect(page.locator('.receipt-card')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'ゴミ箱（1件）' })).toBeVisible()
    await page.goto('/?view=backup')
    await expect(page.getByText(/バックアップ対象のレシートがありません/)).toBeVisible()
  } finally { await context.close() }
  context = await chromium.launchPersistentContext(path, options)
  try {
    const page = context.pages()[0]
    await context.setOffline(true)
    await page.goto(bin)
    await page.addStyleTag({ content: 'html {font-size:200%}' })
    await expect(page.locator('.receipt-card')).toContainText('削除日時')
    await expect(page.locator('.receipt-thumbnail img')).toBeVisible()
    await page.locator('.receipt-card').click()
    await expect(page.getByText('情報を編集')).toHaveCount(0)
    await expect(page.getByAltText('閲覧用レシート')).toBeVisible()
    await button(page, '原本').click()
    await page.getByLabel('原本の区間').selectOption('1')
    await expect(page.getByAltText('原本 2')).toBeVisible()
    await button(page, '完全に削除').click()
    await expect(page.getByRole('dialog')).toContainText('元に戻せません')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await button(page, 'キャンセル').click()
    await button(page, '元に戻す').click()
    await expect(page.getByText('ゴミ箱は空です。')).toBeVisible()
    await page.getByRole('link', { name: '一覧に戻る' }).click()
    await expect(page.locator('.receipt-card')).toHaveCount(1)
    const after = await snapshot(page)
    expect(after.versions).toEqual(before.versions)
    expect(after.assets).toEqual(before.assets)
    expect(after.receipts[0]).toMatchObject(before.receipts[0] as Receipt)
    expect(after.version).toBe(1)
  } finally { await context.close() }
})

test('全件ZIPからゴミ箱だけを除外し、旧ZIPは保留→復帰後一致→完全削除後に追加予定', async ({ page }) => {
  await page.goto(list)
  await register(page, '残す店', 'long')
  await button(page, '一覧に戻る').click()
  await register(page, '比較店', 'short', '', '0')
  const url = page.url()
  const original = await download(page)
  expect(original.data.receipts).toHaveLength(2)
  await page.goto(url)
  await move(page)
  const current = await download(page)
  expect(current.data.receipts.map((r: Receipt) => r.merchant)).toEqual(['残す店'])
  expect(current.data.imageVersions).toHaveLength(1)
  expect(current.data.imageAssets).toHaveLength(3)
  await compare(page, original.buffer)
  await expect(page.getByText('現在 1件 → 取り込み後 1件')).toBeVisible()
  await expect(page.getByText('完全一致で除外 1件')).toBeVisible()
  await page.getByText(/保留（ゴミ箱に一致候補あり）/).click()
  await expect(page.getByRole('link', { name: /ゴミ箱で確認/ })).toBeVisible()
  await expect(page.getByLabel('この組み合わせの扱い')).toHaveCount(0)
  await page.goto(list)
  await openTrash(page, '比較店')
  await button(page, '元に戻す').click()
  await expect(page.getByText('一覧に戻しました。')).toBeVisible()
  expect((await download(page)).data.receipts).toEqual(original.data.receipts)
  await compare(page, original.buffer)
  await expect(page.getByText('完全一致で除外 2件')).toBeVisible()
  await page.goto(url)
  await move(page)
  await openTrash(page, '比較店')
  await button(page, '完全に削除').click()
  await button(page, '完全に削除する').click()
  await expect(page.getByText('完全に削除しました。')).toBeVisible()
  await compare(page, original.buffer)
  await expect(page.getByText('現在 1件 → 取り込み後 2件')).toBeVisible()
  await expect(page.getByText('完全一致で除外 1件')).toBeVisible()
})

test('画像版・縮小・全履歴の一括削除は失敗時に巻き戻り、共通分類と他のレシートを保護する', async ({ page }) => {
  await page.goto(list)
  await register(page, '他の店')
  await button(page, '一覧に戻る').click()
  await register(page, '削除対象')
  await page.getByText('画像を編集').click()
  await button(page, '右に90度回転').click()
  await expect(page.getByRole('img', { name: '編集後のプレビュー' }).locator('canvas')).toHaveAttribute('height', '480')
  await button(page, 'レシートを保存').click()
  await page.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
  await expect(button(page, 'レシートを削除')).toBeVisible()
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('recisuru')
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['categories', 'receipts'], 'readwrite')
      const store = tx.objectStore('receipts')
      const rows = store.getAll()
      rows.onsuccess = () => {
        tx.objectStore('categories').add({ datasetId: rows.result[0].datasetId, categoryId: 'food', name: '食費', nameKey: '食費' })
        for (const r of rows.result) store.put({ ...r, categoryId: 'food', categoryKey: 'food', memo: 'メモを維持' })
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
  }))
  await page.reload()
  const original = await snapshot(page)
  expect(original.versions).toHaveLength(3)
  await move(page)
  await openTrash(page, '削除対象')
  await expect(page.getByText('食費', { exact: true })).toBeVisible()
  await button(page, '元に戻す').click()
  await page.getByText('ゴミ箱は空です。').waitFor()
  const restored = await snapshot(page)
  expect(restored.assets).toEqual(original.assets)
  expect(restored.versions).toEqual(original.versions)
  expect(restored.receipts).toMatchObject(original.receipts)
  await page.goto(list)
  await page.getByRole('button', { name: /削除対象/ }).click()
  await move(page)
  await openTrash(page, '削除対象')
  const before = await snapshot(page)
  await button(page, '完全に削除').click()
  await page.keyboard.press('Escape')
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => {
    const remove = IDBObjectStore.prototype.delete
    IDBObjectStore.prototype.delete = function (key) {
      if (this.name === 'receipts') {
        IDBObjectStore.prototype.delete = remove
        throw new DOMException('疑似障害', 'AbortError')
      }
      return remove.call(this, key)
    }
  })
  await button(page, '完全に削除').click()
  await button(page, '完全に削除する').click()
  await expect(page.getByRole('alert')).toContainText('変更を取り消しました')
  expect(await snapshot(page)).toEqual(before)
  await button(page, '完全に削除').click()
  await button(page, '完全に削除する').click()
  await page.getByText('完全に削除しました。').waitFor()
  const after = await snapshot(page)
  const other = (before.receipts as Receipt[]).find(r => r.merchant === '他の店')!
  expect(after.receipts).toEqual([other])
  expect(after.assets).toEqual(before.assets.filter(a => a.receiptId === other.receiptId))
  expect(after.versions).toEqual(before.versions.filter(v => (v as Receipt).receiptId === other.receiptId))
  await page.goto(list)
  await page.locator('.receipt-card').click()
  await expect(page.getByText('食費', { exact: true })).toBeVisible()
  await expect(page.getByText('メモを維持', { exact: true })).toBeVisible()
})

test('別タブの編集・復帰後に古い削除確認と編集を拒否する', async ({ page, context }) => {
  await page.goto(list)
  await register(page, '変更前')
  const other = await context.newPage()
  await other.goto(page.url())
  await button(page, 'レシートを削除').click()
  await button(other, '情報を編集').click()
  await other.getByLabel('店舗名').fill('変更後')
  await button(other, '保存').click()
  await other.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
  await expect(other.getByRole('heading', { name: '変更後' })).toBeVisible()
  await button(page, 'ゴミ箱に移動').click()
  await expect(page.getByRole('alert')).toContainText('別のタブ')
  await page.reload()
  await button(page, '情報を編集').click()
  await page.getByLabel('金額（円）').fill('930')
  await move(other)
  await openTrash(other, '変更後')
  const third = await context.newPage()
  await third.goto(other.url())
  await button(third, '完全に削除').click()
  await button(other, '元に戻す').click()
  await other.getByText('一覧に戻しました。').waitFor()
  await button(third, '完全に削除する').click()
  await expect(third.getByRole('alert')).toContainText('別のタブ')
  await button(page, '保存').click()
  await expect(page.getByRole('alert')).toContainText('別のタブ')
  expect((await snapshot(page)).receipts).toHaveLength(1)
})

test('別のレシートから参照されている画像を完全削除しない', async ({ page }) => {
  await page.goto(list)
  await register(page, '別のレシート')
  await button(page, '一覧に戻る').click()
  await register(page, '対象レシート')
  await move(page)
  await openTrash(page, '対象レシート')
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('recisuru')
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('receipts', 'readwrite')
      const store = tx.objectStore('receipts')
      const rows = store.getAll()
      rows.onsuccess = () => {
        const target = rows.result.find(r => r.trashedAt)
        const other = rows.result.find(r => !r.trashedAt)
        store.put({ ...other, thumbnailAssetId: target.thumbnailAssetId })
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
  }))
  const before = await snapshot(page)
  await button(page, '完全に削除').click()
  await button(page, '完全に削除する').click()
  await expect(page.getByRole('alert')).toContainText('別のレシートが画像や履歴を参照')
  expect(await snapshot(page)).toEqual(before)
})
