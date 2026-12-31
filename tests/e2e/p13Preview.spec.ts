import { expect, test } from '@playwright/test'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { register, snapshot } from './p08Fixture'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const file = (buffer: Buffer, name = 'renamed.zip') => ({ name, buffer, mimeType: 'application/zip' })
async function part(part: number, fault = '', setId = 'dummy', totalParts = 2) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { level: 0, useWebWorkers: false })
  const createdAt = '2026-12-28T01:23:00.000Z'
  const receiptId = 'r' + part
  const common = { createdAt, receiptId, datasetId: 'sample' }
  const ids = ['orig' + part, 'display' + part]
  const data = {
    active: { key: 'activeDataset', datasetId: 'sample', revision: 2 },
    categories: [{ categoryId: 'food', name: fault === 'rename' ? '食品' : '食費' }],
    receipts: [{ ...common, revision: 1, updatedAt: createdAt, purchaseDate: null, merchant: (fault === 'conflict' ? '別の店' : '見本店') + part,
      totalYen: 100, memo: '見本', categoryId: fault === 'category' ? 'other' : 'food', originalAssetIds: [ids[0]],
      currentImageVersionId: receiptId, previousImageVersionId: null }],
    imageVersions: [{ ...common, imageVersionId: receiptId, recipeVersion: fault === 'recipe' ? 2 : 1, recipe: { kind: 'sample' },
      sourceAssetIds: [ids[0]], displayAssetIds: [ids[1]] }],
    imageAssets: ids.map((assetId, i) => ({ ...common, assetId, width: fault === 'width' ? 3 : 1, height: 1,
      mimeType: 'image/png', role: i ? 'corrected' : 'original', byteLength: png.length })),
  }
  const files: object[] = []
  async function add(path: string, b: Buffer, assetId?: string) {
    files.push({ path, assetId, size: b.length, sha256: fault === 'hash' && assetId ? '0'.repeat(64) : createHash('sha256').update(b).digest('hex') })
    if (fault !== 'missing' || !assetId) await writer.add(path, new Uint8ArrayReader(b))
  }
  await add('data.json', Buffer.from(JSON.stringify(data)))
  for (const id of ids) await add('images/' + id + '.png', png, id)
  const manifest = { format: 'recisuru-backup', formatVersion: 1, createdAt, setId, part, source: 'test',
    totalParts, totalCount: fault === 'count' ? 3 : totalParts, receiptCount: 1, receiptIds: [receiptId], files }
  await writer.add('manifest.json', new Uint8ArrayReader(Buffer.from(JSON.stringify(manifest))))
  return file(Buffer.from(await writer.close()), '見本' + part + '.zip')
}

test('分冊の追加・不足・再選択・別セットの一括選択。空の端末に書き込まない', async ({ page }) => {
  await page.goto('/?view=backup')
  await page.getByRole('link', { name: /過去のレシートを見る/ }).click()
  const input = page.locator('input[type=file]')
  const a = await part(1), b = await part(2)
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'ZIPを選ぶ' }).click()
  const chooser = await picker
  expect(chooser.isMultiple()).toBe(true)
  await chooser.setFiles(b)
  await expect(page.getByRole('alert')).toContainText('1冊目が不足')
  await expect(page.getByRole('button', { name: 'ZIPを追加する' })).toBeEnabled()
  await expect(page.getByText('見本店2')).toHaveCount(0)
  await input.setInputFiles([file(a.buffer), b, await part(1, '', 'other'), await part(2, '', 'other')])
  await expect(page.getByText('全2冊の内容を確認しました')).toHaveCount(2)
  await expect(page.getByText('同じZIPは1冊として数えました。')).toBeVisible()
  await expect(page.getByText(/画像 4枚/)).toHaveCount(2)
  await page.getByText('見本店1').first().click()
  await expect(page.getByText(/カテゴリー.*食費/)).toBeVisible()
  await page.getByLabel('画像を切り替え').selectOption('1')
  await expect(page.getByAltText('原本のプレビュー')).toBeVisible()
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await page.getByText(/選択したファイル/).first().click()
  await page.getByText('2冊目を選択から外す').first().click()
  await expect(page.getByRole('alert')).toContainText('2冊目が不足')
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
})

test('4冊と2冊を順不同で選択してもセットを混ぜない', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?view=preview')
  const files = await Promise.all([part(4, '', 'four', 4), part(1), part(1, '', 'four', 4),
    part(3, '', 'four', 4), part(2), part(2, '', 'four', 4)])
  await page.locator('input[type=file]').setInputFiles(files)
  await expect(page.getByText('全4冊の内容を確認しました')).toHaveCount(1)
  await expect(page.getByText('全2冊の内容を確認しました')).toHaveCount(1)
  await expect(page.getByText('見本店1')).toHaveCount(2)
  await expect(page.getByText('見本店4')).toHaveCount(1)
})

test('破損・画像不足・不正な画像と管理情報のプレビューを拒否', async ({ page }) => {
  await page.goto('/?view=preview')
  const a = await part(1)
  for (const broken of [file(a.buffer.subarray(0, -12)), await part(2, 'missing'), await part(2, 'category'),
    await part(2, 'width'), await part(2, 'hash'), await part(2, 'recipe'), await part(2, 'count'), await part(1, 'conflict')]) {
    await page.locator('input[type=file]').setInputFiles([a, broken])
    await expect(page.getByRole('alert')).toContainText('追加していません')
    await expect(page.locator('.receipt-card')).toHaveCount(0)
  }
})

for (const mode of ['missing', 'rejected']) {
  test('標準計算が使えない場合も照合し、不一致を拒否する ' + mode, async ({ page }) => {
    await page.addInitScript(failure => {
      if (failure === 'missing') Object.defineProperty(crypto, 'subtle', { value: undefined })
      else crypto.subtle.digest = async () => { throw new DOMException('unavailable', 'NotSupportedError') }
    }, mode)
    await page.goto('/?view=preview')
    const input = page.locator('input[type=file]')
    await input.setInputFiles(await part(1, 'hash'))
    await expect(page.getByRole('alert')).toContainText('画像の照合に失敗')
    await input.setInputFiles([await part(1), await part(2)])
    await expect(page.getByText('全2冊の内容を確認しました')).toHaveCount(1)
  })
}

test('ZIP照合中の経過時間と中止を表示し、遅れて戻った計算結果を反映しない', async ({ page }) => {
  await page.addInitScript(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest = async (algorithm, bytes) => {
      if (bytes.byteLength > 100 && document.querySelector('.receipt-card')) {
        await new Promise<void>(resolve => document.addEventListener('click', () => resolve(), { once: true }))
      }
      return digest(algorithm, bytes)
    }
  })
  await page.goto('/?view=preview')
  await expect(page.getByText(/Google Drive/)).toBeVisible()
  const input = page.locator('input[type=file]')
  await input.setInputFiles([await part(1), await part(2)])
  await page.getByText('見本店1').click()
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await input.setInputFiles(await part(1, '', 'next'))
  await expect(page.getByRole('progressbar', { name: 'ZIP全体を照合中' })).toBeVisible()
  await expect(page.getByText(/経過時間.*0分[1-9]秒/)).toBeVisible()
  await page.getByRole('button', { name: '中止', exact: true }).click()
  await expect(page.getByText(/確認を中止しました/)).toBeVisible()
  await expect(page.getByText('全2冊の内容を確認しました')).toHaveCount(1)
  await page.getByText('見本店1').click()
  await expect(page.getByAltText('仕上がりのプレビュー')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('確認中に中止しても直前の選択は残る', async ({ page }) => {
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window)
    let calls = 0
    window.createImageBitmap = async (image: ImageBitmapSource) => {
      if (++calls === 3) await new Promise(resolve => setTimeout(resolve, 1000))
      return decode(image)
    }
  })
  await page.goto('/?view=preview')
  const input = page.locator('input[type=file]')
  await input.setInputFiles(await part(1))
  await expect(page.getByRole('alert')).toContainText('2冊目が不足')
  await input.setInputFiles(await part(2))
  await page.getByText('中止', { exact: true }).click()
  await expect(page.getByRole('status')).toContainText('中止しました')
  await expect(page.getByRole('alert')).toContainText('2冊目が不足')
  await expect(page.locator('.receipt-card')).toHaveCount(0)
})

test('実装の書き出し→オフライン縦画面での確認、保存済みの見本は不変', async ({ page, context }) => {
  await page.goto('/?view=receipts')
  await register(page, '見本の長尺', 'long', '2026-12-23', '1580')
  const before = await snapshot(page)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.goto('/?view=backup')
  const download = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  const buffer = await readFile(await (await download).path())
  await context.setOffline(true)
  await page.getByRole('link', { name: /過去のレシートを見る/ }).click()
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addStyleTag({ content: 'html {font-size:200%}' })
  await page.getByLabel('確認するバックアップZIP').setInputFiles(file(buffer))
  await expect(page.getByText('見本の長尺')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByRole('searchbox').fill('2026/12/23 1,580')
  await page.getByText('見本の長尺').click({ timeout: 5000 })
  await expect(page.getByAltText('仕上がりのプレビュー')).toBeVisible()
  await expect(page.locator('.archive-detail').getByText(/1,580円/)).toBeVisible()
  const long = page.getByAltText('仕上がりのプレビュー')
  expect(await long.evaluate(img => img.clientHeight > img.clientWidth * 2)).toBe(true)
  await long.evaluate(img => img.scrollIntoView({ block: 'end' }))
  await expect(long).toBeInViewport()
  await page.getByText('画像を拡大', { exact: true }).click()
  await page.goBack()
  await expect(page.getByText('画像を拡大', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await page.getByText('取り込み予定を確認').click()
  await expect(page.getByText('完全一致で除外 1件')).toBeVisible()
  await expect(page.getByText('現在 1件 → 取り込み後 1件')).toBeVisible()
  expect(await snapshot(page)).toEqual(before)
})

test('空の保存先と複数セットの分類解決、候補同士の選択・戻る・再選択', async ({ page }) => {
  await page.goto('/?view=preview')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addStyleTag({ content: 'html {font-size:200%}' })
  const input = page.locator('input[type=file]')
  const start = page.getByText('取り込み予定を確認')
  const first = await part(1, '', 'a', 1)
  await input.setInputFiles(first)
  await start.click()
  await expect(page.getByText('現在 0件 → 取り込み後 1件')).toBeVisible()
  await page.goBack()
  await expect(start).toBeVisible()
  await input.setInputFiles(await part(1, 'rename', 'b', 1))
  await start.click()
  await expect(page.getByText(/保留（分類未解決）/)).toBeVisible()
  const category = page.getByLabel(/の割り当て/)
  await category.selectOption({ index: 1 })
  await expect(page.getByText('完全一致で除外 1件')).toBeVisible()
  await category.selectOption('new')
  await page.getByLabel('新しいカテゴリー名').fill('別の食品')
  await expect(page.getByText('現在 0件 → 取り込み後 0件')).toBeVisible()
  await page.locator('.preview-row button').first().click()
  await expect(page.getByText(/違う項目.*カテゴリー/)).toBeVisible()
  const choice = page.getByLabel('この組み合わせの扱い')
  await expect(choice).toHaveValue('')
  await choice.selectOption('both')
  await expect(page.getByText('現在 0件 → 取り込み後 2件')).toBeVisible()
  await choice.selectOption({ label: '下の候補だけ残す' })
  await expect(page.getByText('本人の見送り 1件')).toBeVisible()
  await choice.selectOption({ label: '上の候補だけ残す' })
  await expect(page.locator('.preview-row button').first()).toContainText('見送り')
  await choice.selectOption('')
  await expect(page.getByText('保留 2件（追加予定に含めません）')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByText(/ZIPの確認に戻る/).click()
  await page.getByRole('button', { name: '破棄して戻る' }).click()
  await input.setInputFiles(first)
  await expect(page.getByText('同じZIPは1冊として数えました。')).toBeVisible()
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
})

test('完全一致の相手が残る場合だけ除外し、選択の変更を保留一覧にも反映する', async ({ page }) => {
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').setInputFiles([
    await part(1, '', 'a', 1), await part(1, '', 'b', 1), await part(1, 'conflict', 'c', 1),
  ])
  await page.getByText('取り込み予定を確認').click()
  const rows = page.locator('.preview-row button')
  await expect(page.getByText('保留 3件（追加予定に含めません）')).toBeVisible()
  await rows.first().click()
  const choice = page.getByLabel('この組み合わせの扱い')
  await choice.selectOption({ label: '上の候補だけ残す' })
  await expect(page.getByText('本人の見送り 1件')).toBeVisible()
  await expect(page.getByText('完全一致で除外 0件')).toBeVisible()
  await page.getByText('保留だけ表示').click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('保留（完全一致の相手が追加予定外）')
  await choice.selectOption({ label: '下の候補だけ残す' })
  await expect(page.getByText('完全一致で除外 1件')).toBeVisible()
  await expect(rows).toHaveCount(0)
  await choice.selectOption('')
  await expect(rows).toHaveCount(3)
  await expect(page.getByText('現在 0件 → 取り込み後 0件')).toBeVisible()
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
})

test('保存済み長尺と変更前ZIPの比較・中止・選択変更は読み取り専用', async ({ page }) => {
  await page.goto('/?view=receipts')
  await register(page, '元の店', 'long')
  const detail = page.url()
  await page.goto('/?view=backup')
  const download = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  const buffer = await readFile(await (await download).path())
  await page.goto(detail)
  await page.getByText('情報を編集').click()
  await page.getByLabel('店舗名', { exact: true }).fill('今の店')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.locator('.receipt-card').filter({ hasText: '保存しました' }).click()
  await expect(page.getByRole('heading', { name: '今の店' })).toBeVisible()
  const before = await snapshot(page)
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').setInputFiles(file(buffer))
  const start = page.getByText('取り込み予定を確認')
  await expect(start).toBeVisible()
  await page.evaluate(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    let once = true
    crypto.subtle.digest = async (algorithm, data) => {
      if (once) {
        once = false
        await new Promise<void>(resolve => document.addEventListener('click', () => resolve(), { once: true }))
      }
      return digest(algorithm, data)
    }
  })
  await start.click()
  await expect(page.getByText(/保存済み画像を照合中/)).toBeVisible()
  await page.getByText('比較を中止').click()
  await expect(page.getByText(/比較を中止しました/)).toBeVisible()
  await start.click()
  await page.locator('.preview-row button').click()
  await expect(page.getByText(/違う項目.*店舗名/)).toBeVisible()
  await expect(page.getByText(/原本の一致箇所.*2枚目/)).toBeVisible()
  await page.getByLabel('画像を切り替え').first().selectOption('1')
  await page.getByText('画像を拡大').first().click()
  await expect(page.getByAltText('原本のプレビュー')).toBeVisible()
  await expect(page.getByAltText('仕上がりのプレビュー')).toBeVisible()
  const choice = page.getByLabel('この組み合わせの扱い')
  await choice.selectOption({ label: '保存済みを残す（今回追加しない）' })
  await expect(page.getByText('本人の見送り 1件')).toBeVisible()
  await choice.selectOption('both')
  await expect(page.getByText('現在 1件 → 取り込み後 2件')).toBeVisible()
  await page.getByText('集計に戻る').click()
  expect(await snapshot(page)).toEqual(before)
})

test('過去の一覧で検索・追加表示・拡大後の戻る位置を保持し、閲覧だけで終了する', async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 794 })
  await page.goto('/')
  await page.getByRole('link', { name: 'バックアップ', exact: true }).click()
  await page.getByRole('link', { name: '過去のレシートを見る' }).click()
  const files = await Promise.all(Array.from({ length: 27 }, (_, i) => part(i + 1, '', 'many', 27)))
  await page.locator('input[type=file]').setInputFiles(files)
  const search = page.getByRole('searchbox')
  const cards = page.locator('.receipt-card')
  await expect(cards).toHaveCount(24)
  await search.fill('存在しない店')
  await expect(cards).toHaveCount(0)
  await page.getByText('検索をクリア').click()
  await search.fill('見本店２７　１００円')
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('見本店27')
  await search.fill('食費')
  await page.getByLabel('並び順').selectOption('oldest')
  await page.getByText('さらに表示').click()
  await expect(cards).toHaveCount(27)
  const target = cards.nth(23)
  const merchant = await target.locator('strong').innerText()
  await target.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const y = await page.evaluate(() => window.scrollY)
  expect(y).toBeGreaterThan(1000)
  await target.click()
  await expect(page.getByRole('heading', { name: merchant, exact: true })).toBeVisible()
  await page.getByText('画像を拡大').click()
  await expect(page.getByText('幅に合わせる')).toBeVisible()
  await page.goBack()
  await expect(page.getByText('画像を拡大')).toBeVisible()
  await page.goBack()
  await expect(search).toHaveValue('食費')
  await expect(page.getByLabel('並び順')).toHaveValue('oldest')
  await expect(cards).toHaveCount(27)
  await expect(target).toHaveAttribute('aria-current', 'true')
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y)
  await target.click()
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await expect(target).toBeInViewport()
  await page.getByRole('button', { name: 'ホーム' }).click()
  await expect(page.getByRole('link', { name: 'レシートを撮影' })).toBeVisible()
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
})

test('選択した分冊の1件だけをカテゴリーとともに復元し、再出力できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%' }))
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').setInputFiles([await part(2), await part(1)])
  await page.getByText('復元するレシートを選ぶ').click()
  await page.getByText('見本店2').click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByRole('button', { name: /選択したレシートを復元/ }).click()
  await expect(page.getByText('新規 1件・再利用 0件')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  page.once('dialog', d => d.accept())
  await page.getByText('1件を復元する').click()
  await expect(page.getByText('1件復元しました')).toBeVisible()
  await expect(page.locator('.receipt-card')).toHaveCount(1)
  await expect(page.locator('.receipt-card')).toContainText('見本店2')
  await expect(page.locator('.receipt-card')).toContainText('食費')
  await page.goto('/?view=backup')
  const download = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  const output = await readFile(await (await download).path())
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').setInputFiles(file(output))
  await expect(page.getByText('見本店2')).toBeVisible()
  await expect(page.getByText('見本店1')).toHaveCount(0)
})
