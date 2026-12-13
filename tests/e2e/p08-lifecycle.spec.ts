import { chromium, expect, test } from '@playwright/test'
import { register, snapshot } from './p08Fixture'

test('ブラウザー終了後も短尺・長尺の全参照と画像のバイト列が一致する', async ({ baseURL }, testInfo) => {
  const path = testInfo.outputPath('persistent-profile')
  const options = { channel: testInfo.project.use.channel, baseURL }
  let context = await chromium.launchPersistentContext(path, options)
  let detailUrl = ''
  let before: Awaited<ReturnType<typeof snapshot>>
  try {
    const page = context.pages()[0]
    await page.goto('/?view=receipts')
    await register(page, '再起動の短尺', 'short', '', '0')
    await page.getByRole('button', { name: '一覧に戻る' }).click()
    await register(page, '再起動の長尺', 'long', '2026-12-13')
    detailUrl = page.url()
    before = await snapshot(page)
    expect(before.receipts).toHaveLength(2)
    expect(before.versions).toHaveLength(2)
    expect(before.assets).toHaveLength(7)
  } finally {
    await context.close()
  }
  context = await chromium.launchPersistentContext(path, options)
  try {
    const page = context.pages()[0]
    await page.goto(detailUrl)
    await expect(page.getByRole('heading', { name: '再起動の長尺' })).toBeVisible()
    await expect(page.getByRole('img', { name: '閲覧用レシート' })).toBeVisible()
    expect(await snapshot(page)).toEqual(before)
  } finally {
    await context.close()
  }
})

test('次版を妨げる他タブを開き、中断後に旧版の画像と管理情報を開ける', async ({ page, context }) => {
  await page.goto('/?view=receipts')
  await register(page, '移行を保護する店舗', 'long', '2026-12-13')
  const before = await snapshot(page)
  const other = await context.newPage()
  await other.goto('/?view=receipts')
  await expect(other.getByRole('button', { name: /移行を保護する店舗/ })).toBeVisible()
  await other.evaluate(() => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open('recisuru', 1)
    opening.onsuccess = () => {
      const release = () => { opening.result.close(); document.removeEventListener('p08-release-connection', release) }
      document.addEventListener('p08-release-connection', release)
      resolve()
    }
    opening.onerror = () => reject(opening.error)
  }))
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const probe = indexedDB.open('recisuru', 2)
    const current = document.createElement('output')
    document.body.append(current)
    probe.onblocked = () => { current.value = '移行待ち' }
    probe.onupgradeneeded = () => {
      const tx = probe.transaction!
      probe.result.createObjectStore('migrationProbe').add('仮データ', 'probe')
      const cursor = tx.objectStore('imageAssets').openCursor()
      cursor.onsuccess = () => {
        const found = cursor.result
        if (!found) return reject(new Error('Missing image for the rollback test'))
        const deletion = found.delete()
        deletion.onsuccess = () => {
          const meta = tx.objectStore('meta')
          const active = meta.get('activeDataset')
          active.onsuccess = () => {
            const changed = meta.put({ ...active.result, revision: 999 })
            changed.onsuccess = () => tx.abort()
          }
        }
      }
    }
    probe.onerror = () => { current.value = probe.error?.name ?? '移行エラー' }
    probe.onsuccess = () => {
      probe.result.close()
      current.value = '予期しない移行完了'
    }
    resolve()
  }))
  await expect(page.getByText('移行待ち', { exact: true })).toBeVisible()
  await other.evaluate(() => document.dispatchEvent(new Event('p08-release-connection')))
  await expect(page.getByText('AbortError', { exact: true })).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
  await page.reload()
  await expect(page.getByRole('img', { name: '閲覧用レシート' })).toBeVisible()
})

test('未対応の新版を旧アプリで開いてもデータを変更せず、更新を案内する', async ({ page }) => {
  await page.goto('/?view=receipts')
  await register(page, '新版を保護する店舗')
  const before = await snapshot(page)
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const probe = indexedDB.open('recisuru', 2)
    probe.onupgradeneeded = () => probe.result.createObjectStore('migrationProbe')
    probe.onerror = () => reject(probe.error)
    probe.onsuccess = () => { probe.result.close(); resolve() }
  }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('最新版のレシスルが必要です。')
  await page.getByRole('button', { name: '再読み込み' }).click()
  await expect(page.getByRole('alert')).toContainText('アプリを更新してください。')
  const after = await snapshot(page)
  expect(after).toEqual({ ...before, version: 2, objectStores: [...before.objectStores, 'migrationProbe'].sort() })
})
