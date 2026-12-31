import { expect, test } from '@playwright/test'

test('マニフェストを配信し本番ビルドをオフラインで再起動できる', async ({ page, context }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  const heading = page.getByRole('link', { name: 'レシートを撮影' })
  await page.goto('/')
  await expect(heading).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')

  const manifestLink = page.locator('link[rel="manifest"]')
  await expect(manifestLink).toHaveCount(1)
  const manifestUrl = new URL((await manifestLink.getAttribute('href'))!, page.url())
  const response = await page.request.get(manifestUrl.href)
  expect(response.ok()).toBe(true)
  const manifest = await response.json()
  expect(manifest).toMatchObject({
    name: 'レシートカンリスルンジャー',
    short_name: 'レシスル',
    display: 'standalone',
    start_url: './',
  })
  for (const icon of manifest.icons) {
    const image = await page.request.get(new URL(icon.src, manifestUrl).href)
    expect(image.status()).toBe(200)
    expect(image.headers()['content-type']).toContain('image/png')
  }

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)

  await page.reload()
  await expect(heading).toBeVisible()
  await page.getByText('設定').click()
  await expect(page.getByText('レシートカンリスルンジャー')).toBeVisible()
  expect(errors).toEqual([])
})

test('幅320pxで文字を拡大しても起動画面が横にはみ出さない', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await page.addStyleTag({ content: 'html { font-size: 200%; }' })

  await expect(page.getByRole('link', { name: 'レシートを撮影' })).toBeVisible()
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(320)
})
