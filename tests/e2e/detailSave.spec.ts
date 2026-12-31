import { expect, test, type Page } from '@playwright/test'
import type { Receipt } from '../../src/receipts/storage'
import { register, snapshot } from './p08Fixture'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const amount = (p: Page) => p.getByLabel('金額（円）')
const save = (p: Page) => button(p, '保存')
const imageSave = (p: Page) => button(p, 'レシートを保存')
const twice = (el: HTMLButtonElement) => { el.click(); el.click() }

async function start(page: Page) {
  await page.goto('/?view=receipts')
  await register(page, '見本店', 'short', '2026-12-03', '1200')
  await button(page, '情報を編集').click()
  await amount(page).fill('2500')
}

async function abortUpdate(page: Page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args)
      if (this.name === 'receipts') {
        IDBObjectStore.prototype.put = put
        request.onsuccess = () => this.transaction.abort()
      }
      return request
    }
  })
}

test('金額だけを更新し、中断・連打・再読込後も画像と履歴は完全に同じ', async ({ page }) => {
  await start(page)
  const before = await snapshot(page)
  await amount(page).fill('1200')
  await expect(save(page)).toBeDisabled()
  await amount(page).fill('0')
  await expect(save(page)).toBeEnabled()
  await abortUpdate(page)
  await save(page).click()
  await expect(page.getByRole('alert')).toContainText('保存')
  await expect(amount(page)).toHaveValue('0')
  expect(await snapshot(page)).toEqual(before)
  await save(page).evaluate(twice)
  await expect(page.locator('.receipt-card')).toContainText('保存しました')
  await page.reload()
  await expect(page.locator('.receipt-card')).toContainText('￥0')
  const after = await snapshot(page)
  const old = before.receipts[0] as Receipt
  expect(after.receipts).toEqual([{ ...old, revision: old.revision + 1, totalYen: 0, updatedAt: expect.any(String) }])
  expect(after.versions).toEqual(before.versions)
  expect(after.assets).toEqual(before.assets)
})

test('情報から画像に進んで戻っても入力を保ち、同時保存は一括で確定する', async ({ page }) => {
  await start(page)
  const before = await snapshot(page)
  await button(page, '画像を編集').click()
  await page.getByText('保存せず戻る').click()
  await expect(amount(page)).toHaveValue('2500')
  await button(page, '画像を編集').click()
  await button(page, '右に90度回転').click()
  await abortUpdate(page)
  await imageSave(page).click()
  await expect(page.getByRole('alert')).toContainText('保存できませんでした')
  expect(await snapshot(page)).toEqual(before)
  await imageSave(page).evaluate(twice)
  await expect(page.getByText('保存しました')).toBeInViewport()
  await page.reload()
  await expect(page.locator('.receipt-card')).toContainText('￥2,500')
  const after = await snapshot(page)
  const old = before.receipts[0] as Receipt
  expect(after.receipts).toHaveLength(1)
  expect(after.receipts[0]).toMatchObject({ receiptId: old.receiptId, totalYen: 2500,
    revision: old.revision + 1, previousImageVersionId: old.currentImageVersionId })
  expect(after.versions).toHaveLength(2)
  expect(after.assets).toEqual(expect.arrayContaining(before.assets))
  await page.locator('.receipt-card').click()
  await expect(page.getByAltText('閲覧用レシート')).toHaveAttribute('height','480')
})

test('情報入力中の別タブ更新を画像編集中も上書きしない', async ({ page, context }) => {
  await start(page)
  const other = await context.newPage()
  await other.goto(page.url())
  await button(other, '情報を編集').click()
  await amount(other).fill('3900')
  await save(other).click()
  await expect(other.getByText('保存しました')).toBeVisible()
  await page.bringToFront()
  const before = await snapshot(page)
  await button(page, '画像を編集').click()
  await button(page, '右に90度回転').click()
  await imageSave(page).click()
  await expect(page.getByRole('alert')).toContainText('別のタブ')
  expect(await snapshot(page)).toEqual(before)
})

test('情報保存後の一覧エラーは再読み込みだけで回復する', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const count = IDBIndex.prototype.count
    IDBIndex.prototype.count = function () {
      IDBIndex.prototype.count = count
      throw new Error('読み込み試験')
    }
  })
  await save(page).click()
  await expect(page.getByRole('alert')).toContainText('保存は完了しました')
  const before = await snapshot(page)
  await button(page,'再読み込み').click()
  await expect(page.getByText('保存しました')).toBeInViewport()
  expect(await snapshot(page)).toEqual(before)
})

for (const scale of [100, 200]) {
  test('320pxで下部4操作と削除の間隔を保持 ' + scale + '%', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('/?view=receipts')
    await register(page, '見本店')
    await page.evaluate(size => { document.documentElement.style.fontSize = size + '%' }, scale)
    const controls = page.locator('.trash-controls > :is(button,a)')
    for (const editing of [false, true]) {
      if (editing) await button(page,'情報を編集').click()
      await expect(controls).toHaveText(['情報を編集','画像を編集','保存','削除'])
      await expect(save(page)).toBeDisabled()
      const rects = await controls.evaluateAll(nodes => nodes.map(el => {
        const { x, y, right, bottom } = el.getBoundingClientRect()
        return { x, y, right, bottom, overflow: el.scrollWidth - el.clientWidth }
      }))
      expect(new Set(rects.map(r => r.y)).size).toBe(1)
      expect(rects.every(r => r.x >= 0 && r.right <= 320 && r.bottom <= 568 && r.overflow <= 1)).toBe(true)
      expect(rects[3].x - rects[2].right).toBeGreaterThanOrEqual(12)
    }
    await amount(page).fill('123')
    await expect(save(page)).toBeEnabled()
    await button(page,'レシートを削除').click()
    await button(page,'キャンセル').click()
    await expect(amount(page)).toHaveValue('123')
  })
}

test('編集履歴が既にある画像でも情報だけなら版を追加・削除しない', async ({ page }) => {
  await page.goto('/?view=receipts')
  await register(page, '履歴あり')
  await page.getByText('画像を編集').click()
  await button(page, '右に90度回転').click()
  await imageSave(page).click()
  await page.locator('.receipt-card').click()
  const before = await snapshot(page)
  expect(before.versions).toHaveLength(2)
  await button(page, '情報を編集').click()
  await amount(page).fill('4321')
  await button(page, '画像を編集').click()
  await imageSave(page).click()
  await expect(page.locator('.receipt-card')).toContainText('￥4,321')
  await page.reload()
  const after = await snapshot(page)
  expect(after.versions).toEqual(before.versions)
  expect(after.assets).toEqual(before.assets)
  expect(after.receipts).toHaveLength(1)
})
