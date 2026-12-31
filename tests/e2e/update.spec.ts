import { test, expect, type Page } from '@playwright/test'
import { ZipWriter, ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { register, snapshot } from './p08Fixture'

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const file = (buffer: Buffer) => ({ name: 'sample.zip', mimeType: 'application/zip', buffer })
const createdAt = '2026-12-11T03:00:00.000Z'
async function fixture(page: Page, count: number, parts: number, setId = 'sample') {
  const pngs = await page.evaluate(n => {
    const canvas = document.createElement('canvas')
    canvas.width = 12
    canvas.height = 24
    const ctx = canvas.getContext('2d')!
    return Array.from({ length: n }, (_, i) => {
      ctx.fillStyle = 'rgb(' + i + ',100,150)'
      ctx.fillRect(0, 0, 12, 24)
      return canvas.toDataURL().split(',')[1]
    })
  }, count)
  const output: Buffer[] = []
  for (let part = 1; part <= parts; part++) {
    const writer = new ZipWriter(new Uint8ArrayWriter(), { level: 0, useWebWorkers: false })
    const receipts = [], imageVersions = [], imageAssets = [], images = []
    const datasetId = 'source'
    for (let i = (part - 1) * count / parts; i < part * count / parts; i++) {
      const common = { datasetId, createdAt, receiptId: 'r' + i }
      const id = (tag: string) => tag + i
      const sourceAssetIds = [id('source')]
      receipts.push({ ...common, revision: 2, updatedAt: createdAt, merchant: '見本店' + String(i).padStart(3, '0'),
        memo: '見本' + i, purchaseDate: null, totalYen: i, categoryId: 'food', originalAssetIds: sourceAssetIds,
        currentImageVersionId: id('current'), previousImageVersionId: id('prior') })
      for (const tag of ['current', 'prior']) imageVersions.push({ ...common, imageVersionId: id(tag), sourceAssetIds,
        recipeVersion: 1, recipe: { kind: 'sample' }, displayAssetIds: [id(tag + 'img')] })
      for (const tag of ['source', 'currentimg', 'priorimg']) {
        const bytes = Buffer.from(pngs[(i + (tag === 'source' ? 0 : tag === 'currentimg' ? 1 : 2)) % count], 'base64')
        imageAssets.push({ ...common, width: 12, height: 24, role: tag === 'source' ? 'original' : 'corrected',
          assetId: id(tag), byteLength: bytes.length, mimeType: 'image/png' })
        images.push({ bytes, assetId: id(tag) })
      }
    }
    const files: object[] = []
    async function add(path: string, bytes: Buffer, assetId?: string) {
      files.push({ path, assetId, size: bytes.length, sha256: digest(bytes) })
      await writer.add(path, new Uint8ArrayReader(bytes))
    }
    const active = { key: 'activeDataset', datasetId, revision: 1 }
    await add('data.json', Buffer.from(JSON.stringify({ active, receipts, imageVersions, imageAssets,
      categories: [{ categoryId: 'food', name: '食費' }] })))
    for (const { bytes, assetId } of images) await add('images/' + assetId + '.png', bytes, assetId)
    await writer.add('manifest.json', new Uint8ArrayReader(Buffer.from(JSON.stringify({ format: 'recisuru-backup',
      formatVersion: 1, setId, source: 'test', createdAt, part, totalParts: parts, totalCount: count,
      receiptCount: receipts.length, receiptIds: receipts.map(r => r.receiptId), files }))))
    output.push(Buffer.from(await writer.close()))
  }
  return output
}

async function contents(buffer: Buffer) {
  const reader = new ZipReader(new Uint8ArrayReader(buffer), { useWebWorkers: false, checkSignature: true })
  const data = new Map<string, Buffer>()
  try {
    for (const e of await reader.getEntries()) {
      if (e.directory) throw new Error()
      data.set(e.filename, Buffer.from(await e.getData(new Uint8ArrayWriter())))
    }
  } finally { await reader.close() }
  return { metadata: JSON.parse(data.get('data.json')!.toString()), manifest: JSON.parse(data.get('manifest.json')!.toString()),
    images: [...data].filter(([key]) => key.startsWith('images/')).map(([key, value]) => [key, digest(value)]) }
}

async function restore(page: Page, files: Buffer[], names: string[]) {
  await page.goto('/?view=preview')
  await page.locator('input[type=file]').setInputFiles(files.map(file))
  await page.getByText('復元するレシートを選ぶ').click()
  for (const name of names) {
    await page.getByRole('searchbox').fill(name)
    await page.getByText(name, { exact: true }).click()
  }
  await page.getByRole('button', { name: /選択したレシートを復元/ }).click()
  page.once('dialog', d => d.accept())
  await page.getByText(names.length + '件を復元する').click()
  await expect(page.getByText(names.length + '件復元しました')).toBeVisible()
}

async function edit(page: Page, from: string, to: string) {
  await page.goto('/?view=receipts')
  await page.getByText(from, { exact: true }).click()
  await page.getByText('情報を編集').click()
  await page.getByLabel('店舗名', { exact: true }).fill(to)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText(to, { exact: true })).toBeVisible()
}

async function open(page: Page, files: Buffer[]) {
  await page.goto('/?view=update')
  await page.getByLabel('更新元のバックアップZIP').setInputFiles(files.map(file))
}
async function download(page: Page) {
  const event = page.waitForEvent('download')
  await page.getByText('ZIPをダウンロード').click()
  const result = await event
  expect(result.suggestedFilename()).toMatch(/^\d{8}_\d{4}_.*更新\d+_ReciSuru.*\.zip$/)
  return readFile(await result.path())
}
async function check(page: Page, bytes: Buffer) {
  await page.locator('.pick-file input').first().setInputFiles(file(bytes))
  await expect(page.getByText(/照合日時/).first()).toBeAttached()
}

test('100件の分冊から2件だけ修正。再起動・再更新・無関係な端末データの除外', async ({ page }) => {
  test.setTimeout(90000)
  const files = await fixture(page, 100, 2)
  const before = await Promise.all(files.map(contents))
  await page.goto('/?view=receipts')
  await register(page, '端末だけの店')
  await restore(page, files, ['見本店001', '見本店090'])
  await edit(page, '見本店001', '修正A')
  await edit(page, '見本店090', '修正B')
  await page.goto('/')
  await page.getByRole('link', { name: 'バックアップ', exact: true }).click()
  await page.getByText('元のバックアップを更新する').click()
  await page.getByLabel('更新元のバックアップZIP').setInputFiles([file(files[1]), file(files[0])])
  await expect(page.getByText('2件を差し替え、98件はそのまま')).toBeVisible()
  const a = await download(page)
  await check(page, a)
  await expect(page.getByText('バックアップを更新しました')).toHaveCount(0)
  await page.reload()
  await page.getByLabel('更新元のバックアップZIP').setInputFiles(files.map(file))
  await expect(page.getByText(/照合済み 1 \/ 2冊/)).toBeVisible()
  const b = await download(page)
  await page.locator('.pick-file input').setInputFiles(file(a))
  await expect(page.getByRole('alert')).toContainText('一致しません')
  await expect(page.getByText('更新前のバックアップを削除しますか？')).toHaveCount(0)
  await check(page, b)
  await expect(page.getByText('バックアップを更新しました')).toBeVisible()
  const after = await Promise.all([a, b].map(contents))
  expect(after[0].manifest.setId).toBe(after[1].manifest.setId)
  expect(after[0].manifest.setId).not.toBe(before[0].manifest.setId)
  for (const [i, part] of after.entries()) {
    expect(part.manifest.totalCount).toBe(100)
    expect(part.images).toEqual(before[i].images)
    for (const key of ['categories', 'imageVersions', 'imageAssets']) expect(part.metadata[key]).toEqual(before[i].metadata[key])
    const original = before[i].metadata.receipts
    expect(part.metadata.receipts).toHaveLength(50)
    for (const [j, r] of part.metadata.receipts.entries()) {
      const name = ({ r1: '修正A', r90: '修正B' } as Record<string, string>)[r.receiptId]
      if (!name) expect(r).toEqual(original[j])
      else expect(r).toEqual({ ...original[j], merchant: name, revision: 3, updatedAt: expect.any(String) })
    }
  }
  await open(page, [a, b])
  await expect(page.getByRole('alert')).toContainText('修正はありません')
  await edit(page, '修正B', '再修正')
  await open(page, [b, a])
  await expect(page.getByText('1件を差し替え、99件はそのまま')).toBeVisible()
  const next = await download(page)
  await check(page, next)
  expect((await contents(next)).manifest.generation).toBe(2)
  const last = await download(page)
  await check(page, last)
  await expect(page.getByText('100件', { exact: true })).toBeVisible()
  await expect(page.getByText('全2冊 照合済み')).toBeVisible()
  expect((await contents(next)).metadata.receipts[1].merchant).toBe('修正A')
  expect((await contents(last)).metadata.receipts[40].merchant).toBe('再修正')
  expect(await Promise.all(files.map(contents))).toEqual(before)
})

test('元と同じレシートを含む別セット、欠冊、混在、破損、中止では変更しない', async ({ page }) => {
  const source = await fixture(page, 4, 2)
  const other = await fixture(page, 4, 2, 'other')
  await restore(page, source, ['見本店000'])
  await edit(page, '見本店000', '変更済み')
  const before = await snapshot(page)
  for (const invalid of [other, [source[0]], [source[0], other[1]], [source[0].subarray(0, -50), source[1]]]) {
    await open(page, invalid)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByText('ZIPをダウンロード')).toHaveCount(0)
  }
  await page.goto('/?view=update')
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window)
    window.createImageBitmap = async (source: ImageBitmapSource) => {
      await new Promise(resolve => setTimeout(resolve, 400))
      return decode(source)
    }
  })
  await page.getByLabel('更新元のバックアップZIP').setInputFiles(source.map(file))
  await page.getByText('中止', { exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('中止')
  expect(await snapshot(page)).toEqual(before)
})

test('書込容量不足と他タブ修正を検知して元のレシートを維持', async ({ page, context }) => {
  const files = await fixture(page, 3, 1)
  await restore(page, files, ['見本店001'])
  await edit(page, '見本店001', '変更済み')
  const before = await snapshot(page)
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: async () => ({
    name: '見本',
    getFileHandle: async (_name: string, options?: { create: boolean }) => {
      if (!options?.create) throw new DOMException('missing', 'NotFoundError')
      return {
        getFile: async () => new File([], 'empty'),
        createWritable: async () => ({
          write: async () => { throw new DOMException('full', 'QuotaExceededError') },
          abort: async () => {}, close: async () => {},
        }),
      }
    },
  }) }))
  await open(page, files)
  await page.getByText('フォルダーを選んで保存').click()
  await expect(page.getByRole('alert')).toContainText('容量')
  await expect(page.getByText('更新前のバックアップを削除しますか？')).toHaveCount(0)
  expect(await snapshot(page)).toEqual(before)
  const other = await context.newPage()
  await edit(other, '変更済み', '別タブの修正')
  await page.getByText('ZIPをダウンロード').click()
  await expect(page.getByRole('alert')).toContainText('変わりました')
  await expect(page.getByText('バックアップを更新しました')).toHaveCount(0)
  await expect(other.getByText('別タブの修正')).toBeVisible()
})

test('別々に3回復元したときの現行件数と保持世代の件数を計測', async ({ page }) => {
  const files = await fixture(page, 3, 1)
  for (let i = 0; i < 3; i++) {
    await restore(page, files, ['見本店00' + i])
    const { receipts, assets } = await snapshot(page)
    await expect(page.locator('.receipt-card')).toHaveCount(i + 1)
    expect(receipts).toHaveLength((i + 1) * (i + 2) / 2)
    console.log('現行件数, 全世代件数, 画像数', i + 1, receipts.length, assets.length)
  }
})

type Scenario = 'delete' | 'keep' | 'partial' | 'changed' | 'lost' | 'denied'
async function prepareOld(page: Page, mode: Scenario) {
  const source = await fixture(page, 4, 2)
  await restore(page, source, ['見本店000'])
  await edit(page, '見本店000', '修正した店')
  await page.goto('/?view=update')
  await page.evaluate(async ({ data, mode }) => {
    const dir = await navigator.storage.getDirectory()
    const handles: FileSystemFileHandle[] = []
    for (const [i, bytes] of data.entries()) {
      const h = await dir.getFileHandle('old' + i + '.zip', { create: true })
      const w = await h.createWritable()
      await w.write(Uint8Array.from(bytes))
      await w.close()
      if (mode === 'partial' && i === 1) Object.assign(h, { remove: async () => { throw Error('unavailable') } })
      if (mode === 'denied') Object.assign(h, { requestPermission: async () => 'denied' })
      handles.push(h)
    }
    await dir.getFileHandle('unrelated.zip', { create: true })
    Object.assign(window, { showOpenFilePicker: async () => handles.reverse() })
  }, { data: source.map(b => Array.from(b)), mode })
  await page.getByText('元のZIPを選ぶ').click()
  const first = await download(page)
  await expect(page.getByText('削除する', { exact: true })).toHaveCount(0)
  const second = await download(page)
  await page.evaluate(async data => {
    const dir = await navigator.storage.getDirectory()
    const out: FileSystemFileHandle[] = []
    for (const [i, bytes] of data.entries()) {
      const h = await dir.getFileHandle('new' + i + '.zip', { create: true })
      const w = await h.createWritable()
      await w.write(Uint8Array.from(bytes))
      await w.close()
      out.push(h)
    }
    Object.assign(window, { showOpenFilePicker: async () => [out.shift()] })
  }, [Array.from(first), Array.from(second)])
  for (let i = 0; i < 2; i++) {
    await page.locator('.pick-file input').first().click()
    await expect(page.locator('.pick-file')).toHaveCount(1 - i)
  }
  await expect(page.getByText('更新前のバックアップを削除しますか？')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.querySelector('.update-result h1')!.getBoundingClientRect().top >=
    document.querySelector('header')!.getBoundingClientRect().bottom)).toBe(true)
  await expect(page.getByText('new1.zip', { exact: true })).toBeHidden()
  await page.getByText('詳細を見る', { exact: true }).click()
  await expect(page.getByText('更新日時', { exact: false })).toContainText('日本時間')
  await expect(page.getByText('new1.zip', { exact: true }).first()).toBeVisible()
  await page.getByText('詳細を見る', { exact: true }).click()
  return [first, second]
}

for (const mode of ['delete', 'keep', 'partial', 'changed', 'lost', 'denied'] as const) {
  test('旧版全冊の削除と保持 ' + mode, async ({ page, browser, baseURL }) => {
    const output = await prepareOld(page, mode)
    const before = await snapshot(page)
    if (mode === 'changed' || mode === 'lost') await page.evaluate(async name => {
      const dir = await navigator.storage.getDirectory()
      const stream = await (await dir.getFileHandle(name)).createWritable()
      await stream.write('different')
      await stream.close()
    }, mode === 'changed' ? 'old1.zip' : 'new1.zip')
    await page.getByRole('button', { name: mode === 'keep' ? '残しておく' : '削除する', exact: true }).click()
    const expected = { delete: '削除完了', keep: '残しました', changed: '削除できませんでした',
      lost: '削除できませんでした', partial: '2冊中1冊', denied: '手動で削除' }
    await expect(page.getByText(expected[mode])).toBeVisible({ timeout: 17000 })
    if (mode === 'partial') await expect(page.getByText('削除結果を確認できませんでした')).toBeVisible()
    if (mode === 'denied') await expect(page.getByText('削除できませんでした')).toBeVisible()
    const remain = await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory()
      const names = []
      for (const name of ['old0.zip', 'old1.zip', 'new0.zip', 'new1.zip', 'unrelated.zip']) {
        try { await dir.getFileHandle(name); names.push(name) }
        catch (e) { if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e }
      }
      return names
    })
    expect(remain).toEqual(['old0.zip', 'old1.zip', 'new0.zip', 'new1.zip', 'unrelated.zip']
      .slice(mode === 'delete' ? 2 : mode === 'partial' ? 1 : 0))
    expect(await snapshot(page)).toEqual(before)
    if (mode === 'delete') {
      const fresh = await browser.newPage({ baseURL })
      try {
        await restore(fresh, output, ['修正した店'])
        await expect(fresh.getByText('修正した店')).toBeVisible()
      } finally { await fresh.close() }
    }
  })
}

test('同じ分に初版を複数作成しても保存先の同名ファイルを保持する', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-31T05:28:20.000Z'))
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: () => navigator.storage.getDirectory() }))
  await page.goto('/?view=receipts')
  await register(page, '同名の見本')
  await page.goto('/?view=backup')
  const name = '20261231_1428_初版_ReciSuru.zip'
  await page.evaluate(async name => {
    const root = await navigator.storage.getDirectory()
    const w = await (await root.getFileHandle(name, { create: true })).createWritable()
    await w.write('keep')
    await w.close()
  }, name)
  await page.getByText('フォルダーを選んで保存').click()
  await expect(page.getByText('バックアップ完了')).toBeVisible()
  await expect(page.locator('.archive-name')).toHaveText(/^20261231_1428_初版_ReciSuru_[a-f0-9]{16}\.zip$/)
  expect(await page.evaluate(async name => {
    const root = await navigator.storage.getDirectory()
    return (await (await root.getFileHandle(name)).getFile()).text()
  }, name)).toBe('keep')
  for (let i = 0; i < 2; i++) {
    await page.getByText('バックアップの詳細').click()
    await page.getByText('新しくバックアップする').click()
    const event = page.waitForEvent('download')
    await page.getByText('ZIPをダウンロード').click()
    const d = await event
    if (i === 0) expect(d.suggestedFilename()).toBe(name)
    else expect(d.suggestedFilename()).toMatch(/^20261231_1428_初版_ReciSuru_[a-f0-9]{16}\.zip$/)
    await page.locator('.pick-file input').setInputFiles({ name: d.suggestedFilename(), mimeType: 'application/zip',
      buffer: await readFile(await d.path()) })
    await expect(page.getByText('バックアップ完了')).toBeVisible()
    await page.reload()
    await expect(page.getByText('バックアップ完了')).toBeVisible()
  }
})

for (const stage of ['permission', 'original', 'updated', 'final', 'remove', 'confirm'] as const) {
  test('旧版処理の応答停止と遅延応答を区別 ' + stage, async ({ page }) => {
    await prepareOld(page, 'delete')
    const before = await snapshot(page)
    await page.evaluate(stage => {
      const proto = FileSystemFileHandle.prototype
      const original = proto.getFile
      const calls: string[] = []
      const pending = new Promise<void>(resolve => Object.assign(window, { answer: resolve }))
      Object.assign(window, { calls })
      let reads = 0
      Object.assign(proto, {
        async requestPermission() {
          if (stage === 'permission') await pending
          return 'granted'
        },
        async remove(this: FileSystemFileHandle) {
          calls.push(this.name)
          if (stage === 'remove') await pending
        },
        async getFile(this: FileSystemFileHandle) {
          if (this.name === 'old0.zip') {
            reads++
            if ((stage === 'original' && reads === 1) || (stage === 'final' && reads === 2) ||
                (stage === 'confirm' && reads === 3)) await pending
          }
          if (stage === 'updated' && this.name === 'new0.zip') await pending
          return original.call(this)
        },
      })
      // Only shorten the provider deadlines, leave rendering and ZIP reader timers intact.
      const later = window.setTimeout.bind(window)
      Object.assign(window, { setTimeout: (fn: TimerHandler, ms: number, ...args: unknown[]) =>
        later(fn, [30000, 120000, 20000, 15000].includes(ms) ? 800 : ms, ...args) })
    }, stage)
    await page.getByRole('button', { name: '削除する', exact: true }).click()
    const status = page.locator('.backup-result [role=status]')
    const steps = { permission: '削除権限の確認', original: '更新前のZIPの再照合', updated: '更新版の再照合',
      final: '削除直前の再照合', remove: '削除の要求', confirm: '削除後の確認' }
    const dispatched = stage === 'remove' || stage === 'confirm'
    await expect(status).toContainText(dispatched ? '削除結果を確認できませんでした' : '削除できませんでした')
    await expect(page.getByText('全2冊 照合済み')).toBeVisible()
    if (dispatched) {
      await expect(status).not.toContainText('手動で削除')
      await expect(status).toContainText('保存先の状態を確認')
    }
    await page.getByText('詳細を見る', { exact: true }).click()
    await expect(page.locator('.update-result details')).toContainText(steps[stage] + 'で応答がない')
    await page.evaluate(async () => {
      (window as unknown as { answer: () => void }).answer()
      await new Promise(resolve => setTimeout(resolve, 200))
    })
    expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual(dispatched ? ['old0.zip'] : [])
    await expect(page.getByRole('button', { name: '削除する', exact: true })).toHaveCount(0)
    await expect(page.locator('.update-result details')).toContainText(steps[stage])
    expect(await snapshot(page)).toEqual(before)
    if (dispatched) {
      await page.reload()
      await page.locator('input[type=file]').evaluate(async (input: HTMLInputElement) => {
        const dir = await navigator.storage.getDirectory()
        const files = new DataTransfer()
        for (const name of ['old0.zip', 'old1.zip']) files.items.add(await (await dir.getFileHandle(name)).getFile())
        input.files = files.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await expect(page.locator('.backup-result [role=status]')).toContainText('削除結果を確認できませんでした')
      await expect(page.locator('.remove-old')).toHaveCount(0)
    }
  })
}

test('削除の反映が遅くても再要求せず、経過時間を表示し完了後ホームに戻る', async ({ page }) => {
  await prepareOld(page, 'delete')
  await page.evaluate(() => {
    const proto = FileSystemFileHandle.prototype as FileSystemFileHandle & { remove(): Promise<void> }
    const read = proto.getFile
    const remove = proto.remove
    const calls: string[] = []
    Object.assign(window, { calls })
    let stale: File | undefined
    let probes = 0
    proto.remove = async function () {
      calls.push(this.name)
      if (this.name === 'old0.zip') stale = await read.call(this)
      await remove.call(this)
    }
    proto.getFile = async function () {
      if (this.name === 'old0.zip' && stale && ++probes <= 2) return stale
      return read.call(this)
    }
  })
  await page.getByRole('button', { name: '削除する', exact: true }).click()
  const status = page.locator('.retire-progress')
  await expect(status.getByRole('progressbar')).toBeVisible()
  await expect(status).toContainText('削除後の確認中')
  await expect(status).toContainText('再確認 1回目')
  await expect(status.getByRole('timer')).toHaveText(/経過 0分[1-4]秒/)
  await expect(page.getByText('削除完了', { exact: true })).toBeVisible({ timeout: 8000 })
  expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual(['old0.zip', 'old1.zip'])
  await expect(page.locator('.update-result .archive-name').first()).toBeHidden()
  await page.getByText('ホームに戻る', { exact: true }).click()
  await expect(page.getByText('レシートを撮影', { exact: true })).toBeVisible()
})
