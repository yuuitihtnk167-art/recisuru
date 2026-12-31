import { expect, test } from '@playwright/test'
import { register } from './p08Fixture'

test('短尺と長尺を保存し、再起動後に同じID・画像・原本をオフラインで開く', async ({ page, context }) => {
  await page.goto('/')
  await page.getByRole('link', { name: '保存したレシートを見る' }).click()
  await expect(page.getByText('レシートはまだありません。')).toBeVisible()
  await register(page, '港の文具店', 'short', '', '0')
  const shortUrl = page.url()
  await expect(page.getByText('￥0', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await register(page, '桜通り商店', 'long', '2026-12-12')
  const longUrl = page.url()
  const displayed = page.getByRole('img', { name: '閲覧用レシート' })
  await expect(displayed).toHaveAttribute('height', '1468')
  await page.getByRole('button', { name: '原本', exact: true }).click()
  await page.getByLabel('原本の区間').selectOption('1')
  await expect(page.getByRole('img', { name: '原本 2' })).toBeVisible()
  await expect(page.getByText('金額未入力', { exact: true })).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(displayed).toBeVisible()
  expect(page.url()).toBe(longUrl)
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await expect(page.locator('.receipt-card')).toHaveCount(2)
  await page.getByRole('button', { name: /港の文具店/ }).click()
  expect(page.url()).toBe(shortUrl)
  await expect(page.getByText('￥0', { exact: true })).toBeVisible()
})

test('容量不足で書き込みを取り消し、既存データと入力を保って再試行する', async ({ page }) => {
  await page.goto('/?view=receipts')
  await register(page, '既存レシート')
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'imageVersions') {
        IDBObjectStore.prototype.add = add
        throw new DOMException('容量不足', 'QuotaExceededError')
      }
      return add.apply(this, args)
    }
  })
  await page.getByText('試験用ツール').click()
  await page.getByRole('button', { name: 'サンプルを登録', exact: true }).click()
  await page.getByLabel('店舗名', { exact: true }).fill('再試行する店舗')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('入力を保持')
  await expect(page.getByLabel('店舗名', { exact: true })).toHaveValue('再試行する店舗')
  const counts = async () => page.evaluate(() => new Promise<number[]>((resolve, reject) => {
    const open = indexedDB.open('recisuru', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const stores = ['receipts', 'imageVersions', 'imageAssets']
      const tx = db.transaction(stores)
      const requests = stores.map((store) => tx.objectStore(store).count())
      tx.oncomplete = () => { db.close(); resolve(requests.map((request) => request.result)) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  expect(await counts()).toEqual([1, 1, 3])
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: '再試行する店舗' })).toBeVisible()
  expect(await counts()).toEqual([2, 2, 6])
})

test('別タブの編集を検出し、確定内容と競合した入力を保持する', async ({ page, context }) => {
  await page.goto('/?view=receipts')
  await register(page, '元の店舗', 'long')
  const second = await context.newPage()
  await second.goto(page.url())
  for (const tab of [page, second]) await tab.getByRole('button', { name: '情報を編集' }).click()
  await page.getByLabel('店舗名', { exact: true }).fill('先に保存した店舗')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
  await expect(page.getByRole('heading', { name: '先に保存した店舗' })).toBeVisible()
  await second.getByLabel('店舗名', { exact: true }).fill('後から入力した店舗')
  await second.getByRole('button', { name: '保存', exact: true }).click()
  await expect(second.getByRole('alert')).toContainText('別のタブで変更されました。')
  await expect(second.getByLabel('店舗名', { exact: true })).toHaveValue('後から入力した店舗')
  await second.getByRole('button', { name: '最新の内容を確認' }).click()
  await expect(second.getByText('先に保存した店舗', { exact: true })).toBeVisible()
  await second.getByRole('button', { name: '入力を保持して編集を続ける' }).click()
  await second.getByRole('button', { name: '保存', exact: true }).click()
  await second.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
  await expect(second.getByRole('heading', { name: '後から入力した店舗' })).toBeVisible()
  await expect(second.getByRole('img', { name: '閲覧用レシート' })).toHaveAttribute('height', '1468')
})

test('日付順を切り替え、段階取得しても未入力日は末尾に残す', async ({ page }) => {
  await page.goto('/?view=receipts')
  for (let i = 1; i <= 14; i++) {
    const date = i < 14 ? `2026-12-${String(i).padStart(2, '0')}` : ''
    await register(page, `店舗 ${i}`, 'short', date)
    await page.getByRole('button', { name: '一覧に戻る' }).click()
  }
  const cards = page.locator('.receipt-card')
  await expect(cards).toHaveCount(12)
  await expect(cards.first()).toContainText('店舗 13')
  await expect.poll(() => page.locator('.receipt-thumbnail img').count()).toBeLessThan(12)
  await page.getByRole('button', { name: 'さらに表示' }).click()
  await expect(cards).toHaveCount(14)
  await expect(cards.last()).toContainText('店舗 14')
  await page.getByLabel('並び順').selectOption('oldest')
  await expect(cards).toHaveCount(12)
  await expect(cards.first()).toContainText('店舗 1')
  await page.getByRole('button', { name: 'さらに表示' }).click()
  await expect(cards).toHaveCount(14)
  await expect(cards.last()).toContainText('店舗 14')
})

test('閲覧用画像が欠けても原本を開き、幅320pxの文字拡大でも操作できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/?view=receipts')
  await register(page, '画像が欠けた場合の確認')
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('recisuru', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('imageAssets', 'readwrite')
      const cursor = tx.objectStore('imageAssets').openCursor()
      cursor.onsuccess = () => {
        const asset = cursor.result
        if (asset?.value.role === 'corrected') asset.delete()
        else asset?.continue()
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  await expect(page.getByText('画像を読み込めません。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '原本', exact: true }).click()
  await expect(page.getByRole('img', { name: '原本 1' })).toBeVisible()
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expect(page.getByRole('button', { name: '一覧に戻る' })).toBeVisible()
})
