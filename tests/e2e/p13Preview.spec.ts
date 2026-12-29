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
    categories: [{ categoryId: 'food', name: '食費' }],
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
  await page.getByRole('link', { name: /ZIPの内容/ }).click()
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
  await page.getByText('選択したファイル').first().click()
  await page.getByText('2冊目を選択から外す').first().click()
  await expect(page.getByRole('alert')).toContainText('2冊目が不足')
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
})

test('4冊と2冊を順不同で選択してもセットを混ぜない', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?view=preview')
  const files = await Promise.all([part(4, '', 'four', 4), part(1), part(1, '', 'four', 4),
    part(3, '', 'four', 4), part(2), part(2, '', 'four', 4)])
  await page.locator('input').setInputFiles(files)
  await expect(page.getByText('全4冊の内容を確認しました')).toBeVisible()
  await expect(page.getByText('全2冊の内容を確認しました')).toBeVisible()
  await expect(page.getByText('見本店1')).toHaveCount(2)
  await expect(page.getByText('見本店4')).toHaveCount(1)
})

test('破損・画像不足・不正な画像と管理情報のプレビューを拒否', async ({ page }) => {
  await page.goto('/?view=preview')
  const a = await part(1)
  for (const broken of [file(a.buffer.subarray(0, -12)), await part(2, 'missing'), await part(2, 'category'),
    await part(2, 'width'), await part(2, 'hash'), await part(2, 'recipe'), await part(2, 'count'), await part(1, 'conflict')]) {
    await page.locator('input').setInputFiles([a, broken])
    await expect(page.getByRole('alert')).toContainText('追加していません')
    await expect(page.getByText('レシートのプレビュー')).toHaveCount(0)
  }
})

for (const mode of ['missing', 'rejected']) {
  test('標準計算が使えない場合も照合し、不一致を拒否する ' + mode, async ({ page }) => {
    await page.addInitScript(failure => {
      if (failure === 'missing') Object.defineProperty(crypto, 'subtle', { value: undefined })
      else crypto.subtle.digest = async () => { throw new DOMException('unavailable', 'NotSupportedError') }
    }, mode)
    await page.goto('/?view=preview')
    const input = page.locator('input')
    await input.setInputFiles(await part(1, 'hash'))
    await expect(page.getByRole('alert')).toContainText('画像の照合に失敗')
    await input.setInputFiles([await part(1), await part(2)])
    await expect(page.getByText('全2冊の内容を確認しました')).toBeVisible()
  })
}

test('ZIP照合中の経過時間と中止を表示し、遅れて戻った計算結果を反映しない', async ({ page }) => {
  await page.addInitScript(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest = async (algorithm, bytes) => {
      if (bytes.byteLength > 100 && document.querySelector('.preview-row')) {
        await new Promise<void>(resolve => document.addEventListener('click', () => resolve(), { once: true }))
      }
      return digest(algorithm, bytes)
    }
  })
  await page.goto('/?view=preview')
  await expect(page.getByText(/数分かかる/)).toBeVisible()
  const input = page.locator('input')
  await input.setInputFiles([await part(1), await part(2)])
  await page.getByText('見本店1').click()
  await input.setInputFiles(await part(1, '', 'next'))
  await expect(page.getByRole('progressbar', { name: 'ZIP全体を照合中' })).toBeVisible()
  await expect(page.getByText(/経過時間.*0分[1-9]秒/)).toBeVisible()
  await page.getByRole('button', { name: '中止', exact: true }).click()
  await expect(page.getByText(/確認を中止しました/)).toBeVisible()
  await expect(page.getByText('全2冊の内容を確認しました')).toBeVisible()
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
  const input = page.locator('input')
  await input.setInputFiles(await part(1))
  await expect(page.getByRole('alert')).toContainText('2冊目が不足')
  await input.setInputFiles(await part(2))
  await page.getByText('中止', { exact: true }).click()
  await expect(page.getByRole('status')).toContainText('中止しました')
  await expect(page.getByRole('alert')).toContainText('2冊目が不足')
  await expect(page.getByText('レシートのプレビュー')).toHaveCount(0)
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
  await page.getByRole('link', { name: /ZIPの内容/ }).click()
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addStyleTag({ content: 'html {font-size:200%}' })
  await page.locator('input').setInputFiles(file(buffer))
  await page.getByText('見本の長尺').click({ timeout: 5000 })
  await expect(page.getByAltText('仕上がりのプレビュー')).toBeVisible()
  await expect(page.getByText(/1,580円/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  expect(await snapshot(page)).toEqual(before)
})
