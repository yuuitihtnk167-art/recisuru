import { expect, test } from '@playwright/test'
import { BlobReader, ZipReader, TextWriter, Uint8ArrayWriter } from '@zip.js/zip.js'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { register, snapshot } from './p08Fixture'

test('空の環境でバックアップを開いてもDBを新規作成しない', async ({ page }) => {
  await page.goto('/?view=backup')
  await expect(page.getByText(/レシートがありません/)).toBeVisible()
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
})

test('オフライン全件ZIP、再読込、破損、他タブ更新を区別し元データを維持', async ({ page, context }) => {
  await page.goto('/?view=receipts')
  await register(page, 'ダミー長尺', 'long', '2026-12-25', '1200')
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await register(page, 'ダミー短尺')
  await page.getByText('画像を編集').click()
  await page.getByRole('button', { name: '右に90度回転' }).click()
  await expect(page.getByRole('img', { name: '編集後のプレビュー' }).locator('canvas')).toHaveAttribute('height', '480')
  await page.getByRole('button', { name: 'レシートを保存' }).click()
  await page.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
  await expect(page.getByRole('link', { name: '画像を編集' })).toBeVisible()
  const before = await snapshot(page)
  expect(before.versions).toHaveLength(3)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.goto('/')
  await context.setOffline(true)
  await page.getByText('バックアップ').click()
  await page.getByText('バックアップする').click()
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  const download = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  const file = await download
  const bytes = await readFile(await file.path())
  await expect(page.getByText(/保存未確認 ・ 未照合/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const reader = new ZipReader(new BlobReader(new Blob([new Uint8Array(bytes)])), { useWebWorkers: false })
  const entries = await reader.getEntries()
  expect(entries.every(e => e.compressionMethod === 0 && !e.encrypted)).toBe(true)
  const first = entries[0]
  if (first.directory) throw Error()
  const data = JSON.parse(await first.getData(new TextWriter()))
  expect(data.receipts).toHaveLength(2)
  expect(data.imageVersions).toHaveLength(3)
  expect(data.imageVersions).toEqual(expect.arrayContaining(before.versions.map(v => {
    const { thumbnailAssetId, ...stored } = v as { thumbnailAssetId: string }
    return stored
  })))
  expect(data.receipts.map((r: {merchant:string}) => r.merchant).sort()).toEqual(['ダミー短尺', 'ダミー長尺'])
  for (const a of before.assets.filter(a => (a as {role?: string}).role !== 'thumbnail')) {
    const entry = entries.find(e => e.filename.startsWith('images/' + a.assetId + '.'))
    if (!entry || entry.directory) throw Error('missing asset')
    expect(createHash('sha256').update(await entry.getData(new Uint8ArrayWriter())).digest('hex')).toBe(a.sha)
  }
  await reader.close()
  await page.reload()
  const select = (buffer: Buffer) => page.locator('input[type=file]').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/zip', buffer })
  const corrupt = Buffer.from(bytes)
  corrupt[150] ^= 1
  await select(corrupt)
  await expect(page.getByRole('alert')).toContainText('一致しません')
  await select(bytes.subarray(0, -10))
  await expect(page.getByRole('alert')).toContainText('一致しません')
  await expect(page.getByText('照合できませんでした')).toBeVisible()
  const pending = await context.newPage()
  await pending.goto('/?view=backup')
  await expect(pending.getByText('もう一度照合する')).toBeVisible()
  await select(bytes)
  await expect(page.getByText('全2件の内容を照合済み')).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
  const preview = await context.newPage()
  await preview.goto('/?view=preview')
  await preview.locator('input').setInputFiles({ name: 'dummy.zip', mimeType: 'application/zip', buffer: bytes })
  await preview.getByText('ダミー短尺').click({ timeout: 5000 })
  await preview.getByLabel('画像を切り替え').selectOption({ label: '3 / 3　直前の仕上がり' })
  await expect(preview.getByAltText('直前の仕上がりのプレビュー')).toBeVisible()
  await preview.close()
  const other = await context.newPage()
  await other.goto('/?view=receipts')
  await register(other, '追加分')
  await pending.locator('input[type=file]').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/zip', buffer: bytes })
  await expect(pending.getByRole('alert')).toContainText('変わりました')
  await expect(pending.getByText('全2件の内容を照合済み')).toHaveCount(0)
})

test('フォルダー保存後に実ファイルを開き直し、保存拒否時は代替可能', async ({ page }) => {
  await page.addInitScript(() => {
    let first = true
    Object.assign(window, { showDirectoryPicker: async () => {
      if (first) { first = false; throw new DOMException('cancel', 'AbortError') }
      return navigator.storage.getDirectory()
    } })
  })
  await page.goto('/?view=receipts')
  await register(page, '保存確認')
  const before = await snapshot(page)
  await page.goto('/?view=backup')
  await page.getByText('フォルダーを選んで保存').click()
  await expect(page.getByRole('alert')).toContainText('中止')
  await expect(page.getByText('ZIPをダウンロード')).toBeEnabled()
  await page.getByText('フォルダーを選んで保存').click()
  await expect(page.getByText('全1件の内容を照合済み')).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
})

test('フォルダー非対応でも保存と照合を区別し、戻った後も未照合から再開できる', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { value: undefined }))
  await page.goto('/?view=receipts')
  await register(page, '架空の店舗')
  const before = await snapshot(page)
  await page.goto('/')
  await page.getByText('バックアップ').click()
  const entry = page.getByRole('link', { name: 'バックアップする', exact: true })
  await entry.click()
  await expect(page.getByRole('definition')).toHaveText(['1件', /[0-9.]+ [KM]B/, '1冊'])
  await expect(page.getByText('フォルダーを選んで保存')).toHaveCount(0)
  await expect(page.getByText(/Google Drive/)).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  const file = await download
  await expect(page.getByText('保存未確認 ・ 未照合')).toBeVisible()
  await page.getByRole('button', { name: '戻る' }).click()
  await entry.click()
  await expect(page.getByText('保存未確認 ・ 未照合')).toBeVisible()
  await expect(page.getByText(/バックアップ完了/)).toHaveCount(0)
  const chooser = page.waitForEvent('filechooser')
  await page.getByText('保存したZIPを選んで照合').click()
  await (await chooser).setFiles(await file.path())
  await expect(page.getByText('バックアップ完了')).toBeVisible()
  await expect(page.getByText('もう一度照合する')).toHaveCount(0)
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  await expect(page.getByText(/照合日時/)).toBeVisible()
  await expect(page.getByText('Google Driveへの同期は未確認です。')).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
  await page.goBack()
  await expect(entry).toBeVisible()
})

test('同名ファイルを上書きせず再保存し、成功後は再試行を表示しない', async ({ page }) => {
  await page.addInitScript(() => {
    let first = true
    Object.assign(window, { showDirectoryPicker: async () => {
      const root = await navigator.storage.getDirectory()
      if (!first) return root
      first = false
      const dir = await root.getDirectoryHandle('used', { create: true })
      return { name: 'used', async getFileHandle(name: string) {
        const file = await dir.getFileHandle(name, { create: true })
        const stream = await file.createWritable()
        await stream.write('dummy')
        await stream.close()
        return file
      } }
    } })
  })
  await page.goto('/?view=receipts')
  await register(page, '再保存テスト')
  const before = await snapshot(page)
  await page.goto('/?view=backup')
  await page.getByText('フォルダーを選んで保存').click()
  await expect(page.getByText('保存できませんでした', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('同名')
  await expect(page.getByText('もう一度照合する')).toHaveCount(0)
  await page.getByRole('button', { name: 'もう一度保存する' }).click()
  await expect(page.getByText('バックアップ完了')).toBeVisible()
  await expect(page.getByText(/もう一度/)).toHaveCount(0)
  await expect(page.getByText(/照合日時/)).toBeVisible()
  const name = await page.locator('.archive-name').innerText()
  expect(await page.evaluate(async filename => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('used')
    return (await (await dir.getFileHandle(filename)).getFile()).text()
  }, name)).toBe('dummy')
  expect(await snapshot(page)).toEqual(before)
})
