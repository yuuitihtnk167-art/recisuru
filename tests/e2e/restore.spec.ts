import { expect, test, type Page, type Browser } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { register, snapshot } from './p08Fixture'

async function zip(page: Page) {
  await page.goto('/?view=backup')
  const file = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  return readFile(await (await file).path())
}

async function samples(browser: Browser, baseURL: string, duplicates = false) {
  const source = await browser.newPage({ baseURL })
  try {
    for (const [i, name] of ['一号店', '二号店', '長尺店'].entries()) {
      await source.goto('/?view=receipts')
      if (!duplicates) await source.evaluate(n => {
        const original = HTMLCanvasElement.prototype.toBlob
        HTMLCanvasElement.prototype.toBlob = function (...args) {
          const ctx = this.getContext('2d')!
          ctx.fillStyle = '#156'
          ctx.fillRect(12, 15, 2 + n, 10)
          original.apply(this, args)
        }
      }, i)
      await register(source, name, i === 2 ? 'long' : 'short', '2026-12-1' + i, String(100 + i))
    }
    return { before: await snapshot(source), buffer: await zip(source) }
  } finally { await source.close() }
}

async function select(page: Page, buffer: Buffer) {
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').setInputFiles({ name: 'dummy.zip', mimeType: 'application/zip', buffer })
  await page.getByText('復元するレシートを選ぶ').click()
}
const plan = async (page: Page) => {
  await page.getByRole('button', { name: /選択したレシートを復元/ }).click()
  await expect(page.getByText('復元する内容を確認')).toBeVisible()
  await expect(page.getByText(/必要容量の目安/)).toBeVisible()
}
async function commit(page: Page, n: number) {
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: new RegExp(n + '件を復元する$') }).click()
}
async function success(page: Page, n: number) {
  await expect(page.getByText(n + '件復元しました')).toBeVisible()
  await expect(page.locator('.just-saved')).toHaveCount(n)
}

test('選択解除、複数復元、長尺と原本、再起動・編集・同じ版の再登録防止', async ({ page, browser, baseURL }) => {
  const { buffer, before } = await samples(browser, baseURL!)
  const bytes = Buffer.from(buffer)
  await select(page, buffer)
  await page.getByText('全件選択', { exact: true }).click()
  await expect(page.getByText('3件選択中')).toBeVisible()
  await page.getByText('選択解除').click()
  await expect(page.getByRole('button', { name: /選択したレシートを復元/ })).toBeDisabled()
  await page.getByText('一号店').click()
  await page.getByText('長尺店').click()
  await plan(page)
  await expect(page.getByText('現在 0件 → 取り込み後 2件')).toBeVisible()
  page.once('dialog', d => d.dismiss())
  await page.getByText('2件を復元する').click()
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
  await commit(page, 2)
  await success(page, 2)
  await expect(page.getByText('二号店')).toHaveCount(0)
  const after = await snapshot(page)
  expect(after.receipts).toHaveLength(2)
  expect(after.versions).toHaveLength(2)
  expect(after.assets).toHaveLength(7)
  for (const a of after.assets) {
    if ((a as { role?: string }).role === 'thumbnail') continue
    expect(before.assets).toContainEqual(expect.objectContaining({ assetId: a.assetId, sha: a.sha }))
  }
  expect(bytes.equals(buffer)).toBe(true)
  await page.reload()
  await expect(page.locator('.receipt-card')).toHaveCount(2)
  expect(await snapshot(page)).toEqual(after)
  await page.getByText('長尺店').click()
  await page.getByText('情報を編集').click()
  await page.getByLabel('店舗名', { exact: true }).fill('修正した長尺店')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.locator('.receipt-card').filter({ hasText: '修正した長尺店' }).click()
  await page.getByText('画像を編集').click()
  await page.getByRole('button', { name: '右に90度回転' }).click()
  await page.getByRole('button', { name: 'レシートを保存' }).click()
  await expect(page.locator('.receipt-card').filter({ hasText: '保存しました' })).toHaveCount(1)
  const edited = await snapshot(page)
  expect(edited.versions).toHaveLength(3)
  await select(page, buffer)
  await page.getByText('全件選択', { exact: true }).click()
  await plan(page)
  await expect(page.getByText('復元済み・完全一致で除外 2件')).toBeVisible()
  await commit(page, 1)
  await success(page, 1)
  await expect(page.locator('.receipt-card')).toHaveCount(3)
  await expect(page.getByText('修正した長尺店')).toBeVisible()
  await select(page, await zip(page))
  await page.getByText('全件選択', { exact: true }).click()
  await plan(page)
  await expect(page.getByText(/除外 3件/)).toBeVisible()
  await expect(page.getByText('新しく復元するレシートはありません。')).toBeVisible()
})

test('保留は取り込まず、再選択後に重複候補を複数選択して残せる', async ({ page, browser, baseURL }) => {
  const { buffer } = await samples(browser, baseURL!, true)
  await select(page, buffer)
  await page.getByText('全件選択', { exact: true }).click()
  await plan(page)
  await expect(page.getByText(/保留 2件/)).toBeVisible()
  await expect(page.getByText('保留を除く1件を復元する')).toBeVisible()
  await commit(page, 1)
  await success(page, 1)
  await expect(page.locator('.receipt-card')).toHaveCount(1)
  await select(page, buffer)
  await page.getByText('全件選択', { exact: true }).click()
  await plan(page)
  const checks = page.getByRole('checkbox')
  await expect(checks).toHaveCount(2)
  await checks.first().check()
  await checks.last().check()
  await page.getByText('選択分と保存済みを両方残す').click()
  await commit(page, 2)
  await success(page, 2)
  await expect(page.locator('.receipt-card')).toHaveCount(3)
})

test('全件復元・既存データ保護、保存容量不足、書込中断と再試行', async ({ page, browser, baseURL }) => {
  const { buffer } = await samples(browser, baseURL!)
  await page.goto('/?view=receipts')
  await register(page, '既存店', 'short', '2026-12-11')
  const before = await snapshot(page)
  await select(page, buffer)
  await page.getByText('全件選択', { exact: true }).click()
  await plan(page)
  await page.evaluate(() => { navigator.storage.estimate = async () => ({ usage: 5, quota: 5 }) })
  await commit(page, 3)
  await expect(page.getByRole('alert')).toContainText('空き容量')
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => {
    navigator.storage.estimate = async () => ({ usage: 5, quota: 1e10 })
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'imageAssets') {
        IDBObjectStore.prototype.add = add
        throw new DOMException('quota', 'QuotaExceededError')
      }
      return add.apply(this, args)
    }
  })
  await commit(page, 3)
  await expect(page.getByRole('alert')).toContainText('空き容量')
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'receipts') {
        IDBObjectStore.prototype.add = add
        args[0] = { ...args[0], memo: '作業領域の不一致を模擬' }
      }
      return add.apply(this, args)
    }
  })
  await commit(page, 3)
  await expect(page.getByRole('alert')).toContainText('保存結果が一致しません')
  expect(await snapshot(page)).toEqual(before)
  await commit(page, 3)
  await success(page, 3)
  await expect(page.locator('.receipt-card')).toHaveCount(4)
  await expect(page.getByText('既存店')).toBeVisible()
})

test('中止、別タブ更新、二重確定でも既存分を維持する', async ({ page, context, browser, baseURL }) => {
  const { buffer } = await samples(browser, baseURL!)
  await page.goto('/?view=receipts')
  await register(page, '既存店')
  const before = await snapshot(page)
  await select(page, buffer)
  await page.getByText('長尺店').click()
  await plan(page)
  await page.evaluate(() => {
    const decode = window.createImageBitmap
    window.createImageBitmap = async (image: ImageBitmapSource) => {
      window.createImageBitmap = decode
      await new Promise(done => setTimeout(done, 800))
      return window.createImageBitmap(image)
    }
  })
  await commit(page, 1)
  await page.getByRole('button', { name: '中止', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('中止しました')
  expect(await snapshot(page)).toEqual(before)
  const other = await context.newPage()
  await other.goto('/?view=receipts')
  await register(other, '別タブの追加')
  const newer = await snapshot(other)
  await commit(page, 1)
  await expect(page.getByRole('alert')).toContainText('変わりました')
  expect(await snapshot(page)).toEqual(newer)
  await select(page, buffer)
  await page.getByText('長尺店').click()
  await plan(page)
  page.once('dialog', d => d.accept())
  await page.getByText('1件を復元する').evaluate(el => { if (el instanceof HTMLElement) { el.click(); el.click() } })
  await success(page, 1)
  await expect(page.locator('.receipt-card')).toHaveCount(3)
  await page.locator('.just-saved button').click()
  await page.getByRole('button', { name: 'レシートを削除' }).click()
  await page.getByRole('button', { name: 'ゴミ箱に移動', exact: true }).click()
  await expect(page.getByText('ゴミ箱に移動しました。')).toBeVisible()
  await select(page, buffer)
  await page.getByText('長尺店').click()
  await plan(page)
  await expect(page.getByText(/保留（ゴミ箱に一致候補あり）/)).toBeVisible()
  await expect(page.getByText('1件を復元する')).toHaveCount(0)
})

test('同じ番号の旧版を両方残しても画像の参照を分けて再登録しない', async ({ page }) => {
  await page.goto('/?view=receipts')
  await register(page, '元の店', 'long')
  const url = page.url()
  const buffer = await zip(page)
  await page.goto(url)
  await page.getByText('情報を編集').click()
  await page.getByLabel('店舗名', { exact: true }).fill('修正後の店')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText('修正後の店')).toBeVisible()
  await select(page, buffer)
  await page.getByText('元の店').click()
  await plan(page)
  await page.locator('.preview-row button').click()
  await page.getByLabel('この組み合わせの扱い').selectOption('both')
  await page.getByText('集計に戻る').click()
  await commit(page, 1)
  await success(page, 1)
  await expect(page.getByText('修正後の店')).toBeVisible()
  await expect(page.getByText('元の店')).toBeVisible()
  await page.getByText('元の店').click()
  await expect(page.getByAltText('閲覧用レシート')).toBeVisible()
  await select(page, buffer)
  await page.getByText('元の店').click()
  await plan(page)
  await expect(page.getByText(/復元済み・完全一致で除外 1件/)).toBeVisible()
  await expect(page.getByText('1件を復元する')).toHaveCount(0)
})

test('切替直後の中断は再読込で監査を完了し、二重に取り込まない', async ({ page, browser, baseURL }) => {
  const { buffer } = await samples(browser, baseURL!)
  await select(page, buffer)
  await page.getByText('一号店').click()
  await plan(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'meta' && args[0].pendingAudit) {
        this.transaction.addEventListener('complete', () => location.replace('/?view=receipts'))
      }
      return put.apply(this, args)
    }
  })
  await commit(page, 1)
  await expect(page.locator('.receipt-library:not(.archive) .receipt-card')).toHaveCount(1)
  await expect(page.getByText('一号店')).toBeVisible()
  const state = await snapshot(page)
  expect(state.meta.find(m => (m as { key: string }).key === 'activeDataset')).not.toHaveProperty('pendingAudit')
  await select(page, buffer)
  await page.getByText('一号店').click()
  await plan(page)
  await expect(page.getByText(/除外 1件/)).toBeVisible()
  expect(await snapshot(page)).toEqual(state)
})

test('長尺の画像修正を別ZIPへ自動照合し、原本と直前の仕上がりを再表示できる', async ({ page, browser, baseURL }) => {
  const { buffer } = await samples(browser, baseURL!)
  await select(page, buffer)
  await page.getByText('長尺店').click()
  await plan(page)
  await commit(page, 1)
  await success(page, 1)
  await page.locator('.receipt-card').click()
  await page.getByText('画像を編集').click()
  await page.getByRole('button', { name: '右に90度回転' }).click()
  await page.getByRole('button', { name: 'レシートを保存' }).click()
  await expect(page.locator('.receipt-card').filter({ hasText: '保存しました' })).toHaveCount(1)
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: async () => navigator.storage.getDirectory() }))
  await page.goto('/?view=update')
  await page.getByLabel('更新元のバックアップZIP').setInputFiles({ name: 'dummy.zip', mimeType: 'application/zip', buffer })
  await page.getByText('フォルダーを選んで保存').click()
  await expect(page.getByText('バックアップを更新しました')).toBeVisible()
  await page.getByText('詳細を見る').click()
  const name = await page.locator('.archive-name').filter({ hasText: '更新01_ReciSuru' }).innerText()
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').evaluate(async (input: HTMLInputElement, name) => {
    const folder = await navigator.storage.getDirectory()
    const files = new DataTransfer()
    files.items.add(await (await folder.getFileHandle(name)).getFile())
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, name)
  await expect(page.locator('.receipt-card')).toHaveCount(3)
  await page.getByText('長尺店').click()
  await expect(page.locator('option').filter({ hasText: '原本' })).toHaveCount(2)
  await expect(page.locator('option').filter({ hasText: '直前の仕上がり' })).toHaveCount(1)
  await expect.poll(() => page.locator('main img').first().evaluate((img: HTMLImageElement) => img.naturalWidth > img.naturalHeight)).toBe(true)
})
