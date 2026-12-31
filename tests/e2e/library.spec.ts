import { expect, test, type Page } from '@playwright/test'
import { register } from './p08Fixture'

const list = '/?view=receipts'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('追加取得した一覧の並びと位置を保持し、別タブ更新後も対象を開ける', async ({ page, context }) => {
  await page.goto(list)
  const count = page.locator('.receipt-count')
  await expect(count).toHaveText('0件')
  for (const name of ['レシートを撮影', '画像を取り込む']) {
    await expect(page.getByRole('link', { name })).toBeVisible()
  }
  for (let i = 1; i <= 16; i++) {
    await register(page, '見本店' + i, 'short', '2026-12-' + String(i).padStart(2, '0'))
    await button(page, '一覧に戻る').click()
  }
  await expect(count).toHaveText('16件')
  const sort = page.getByLabel('並び順')
  const cards = page.locator('.receipt-card')
  await sort.selectOption('saved')
  await expect(cards.first()).toContainText('見本店16')
  await button(page, 'さらに表示').click()
  await expect(cards).toHaveCount(16)
  await expect(cards.last()).toContainText('見本店1')
  expect(new Set(await cards.allTextContents()).size).toBe(16)
  await sort.selectOption('oldest')
  await expect(cards.first()).toContainText('見本店1')
  await button(page, 'さらに表示').click()
  await expect(cards).toHaveCount(16)
  const target = cards.nth(13)
  await target.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const y = await page.evaluate(() => scrollY)
  expect(y).toBeGreaterThan(500)
  for (const android of [true, false]) {
    await target.click()
    await expect(page.getByRole('heading', { name: '見本店14' })).toBeVisible()
    if (android) await page.goBack()
    else await button(page, '一覧に戻る').click()
    await expect(sort).toHaveValue('oldest')
    await expect(target).toBeInViewport()
    await expect(target).toHaveAttribute('aria-current', 'true')
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(y)
  }
  await target.click()
  await page.getByText('画像を編集').click()
  await button(page, '右に90度回転').click()
  await button(page, 'レシートを保存').click()
  await expect(sort).toHaveValue('oldest')
  await expect(cards).toHaveCount(16)
  await expect(target).toContainText('見本店14')
  await expect(target.getByText('保存しました')).toBeInViewport()
  await target.click()
  const other = await context.newPage()
  await other.goto(page.url())
  await button(other, '情報を編集').click()
  await other.getByLabel('店舗名').fill('別タブで更新')
  await button(other, '保存').click()
  await other.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
  await expect(other.getByRole('heading', { name: '別タブで更新' })).toBeVisible()
  await other.close()
  await page.goBack()
  await expect(target).toContainText('別タブで更新')
  await expect(target).toBeInViewport()
  await page.getByRole('link', { name: /ゴミ箱/ }).click()
  await expect(page.getByText('ゴミ箱は空です。')).toBeVisible()
  await page.goBack()
  await expect(sort).toHaveValue('oldest')
  await expect(cards).toHaveCount(16)
})

for (const mode of ['dark', 'light'] as const) {
  test('長尺画像の末尾と固定操作を重ねない 320px・200% ' + mode, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.emulateMedia({ colorScheme: mode })
    await page.goto(list)
    await register(page, '駅前の長い長い店舗名テスト', 'long', '2026-12-20', '12580')
    await page.addStyleTag({ content: 'html { font-size: 200% }' })
    await expect(page.getByAltText('閲覧用レシート')).toBeVisible()
    await button(page, '拡大').click()
    const area = page.locator('.receipt-content')
    await area.evaluate(el => { el.scrollTop = el.scrollHeight })
    const bounds = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      return [document.documentElement.scrollWidth, document.querySelector('.receipt-content')!.scrollWidth,
        rect('.receipt-viewer').bottom, rect('.trash-controls').top, rect('.receipt-content').height]
    })
    expect(bounds[0]).toBe(320)
    expect(bounds[1]).toBeLessThanOrEqual(320)
    expect(bounds[2]).toBeLessThanOrEqual(bounds[3])
    expect(bounds[4]).toBeGreaterThan(150)
    for (const action of [button(page, '戻る'), button(page, '情報を編集'), page.getByText('画像を編集'), button(page, 'レシートを削除')]) {
      await expect(action).toBeInViewport({ ratio: 1 })
    }
    await button(page, 'レシートを削除').click()
    await button(page, 'キャンセル').click()
    await page.goBack()
    await expect(button(page, '縮小')).toBeDisabled()
    await page.goBack()
    await expect(page.locator('.receipt-card')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  })
}
