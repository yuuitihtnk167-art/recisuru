import { buildUpdate } from '../../src/backup/update'
import { expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { categoryKey, classify, differences, indexRows, pair, prepare, summarize, type Choice } from '../../src/backup/plan'
import type { Snapshot } from '../../src/backup/snapshot'
import type { CheckedPart } from '../../src/backup/inspect'

const createdAt = '2026-12-28T01:23:00.000Z'
const signal = new AbortController().signal
const noop = () => {}
const food = { categoryId: 'food', name: '食費' }
function sample(receiptId = 'a', originals = ['1', '2'], datasetId = 'device'): Snapshot {
  const common = { receiptId, createdAt, datasetId }
  const sourceAssetIds = originals.map((_, i) => datasetId + i)
  const display = datasetId + 'display'
  const version = datasetId + 'v'
  return {
    active: { key: 'activeDataset', datasetId, revision: 1 },
    categories: [],
    receipts: [{ ...common, merchant: '見本', memo: null, purchaseDate: '2026-12-20', totalYen: 0, revision: 1,
      updatedAt: createdAt, originalAssetIds: sourceAssetIds, currentImageVersionId: version, previousImageVersionId: null,
      categoryId: null, dateKey: datasetId, categoryKey: datasetId, thumbnailAssetId: datasetId }],
    versions: [{ ...common, sourceAssetIds, displayAssetIds: [display], recipe: { kind: 'sample' },
      imageVersionId: version, recipeVersion: 1, thumbnailAssetId: datasetId }],
    assets: [...sourceAssetIds, display].map((assetId, i) => {
      const blob = new Blob([originals[i] ?? 'display'], { type: 'image/png' })
      return { ...common, assetId, blob, role: assetId === display ? 'composite' : 'segment',
        mimeType: blob.type, byteLength: blob.size, width: 1, height: 2 }
    }),
  }
}
async function checked(data: Snapshot, setId = 'set'): Promise<CheckedPart> {
  const files = await Promise.all(data.assets.map(async a => ({ assetId: a.assetId, path: a.assetId,
    size: a.byteLength, sha256: createHash('sha256').update(new Uint8Array(await a.blob.arrayBuffer())).digest('hex') })))
  return { data, hash: setId, file: new File([], 'sample'), manifest: { setId, source: 'test', createdAt, part: 1,
    totalCount: 1, receiptCount: 1, totalParts: 1, receiptIds: [data.receipts[0].receiptId], format: 'recisuru-backup',
    formatVersion: 1, files: [{ path: 'data.json', size: 0, sha256: '' }, ...files] } }
}
it('ignores storage keys, thumbnails and indexes, reuses verified hashes across sets', async () => {
  const p = await checked(sample('a', undefined, 'another'))
  for (const a of p.data.assets) a.blob.arrayBuffer = () => { throw Error('read twice') }
  const input = await prepare([p, await checked(sample(), 'other')], sample(), signal, noop)
  expect(summarize(input, indexRows(input, new Map()), new Map())).toMatchObject({ identical: 2, added: 0, required: 0 })
})
it('checks same ID even with unrelated images, ordering, dates, edits, previous versions and display bytes', async () => {
  for (const field of ['id', 'order', 'date', 'edit', 'prior', 'display', 'memo', 'revision']) {
    const s = sample('a', field === 'order' ? ['2', '1'] : field === 'id' ? ['3', '4'] : undefined)
    if (field === 'date') s.receipts[0].updatedAt = '2026-12-29T01:23:00.000Z'
    if (field === 'memo') s.receipts[0].memo = '差'
    if (field === 'revision') s.receipts[0].revision++
    if (field === 'edit') s.versions[0].recipe = { kind: 'capture', finish: null, seams: [] }
    if (field === 'prior') {
      s.versions.push({ ...s.versions[0], imageVersionId: 'old' })
      s.receipts[0].previousImageVersionId = 'old'
    }
    if (field === 'display') s.assets[2].blob = new Blob(['changed'])
    const input = await prepare([await checked(s)], sample(), signal, noop)
    const index = indexRows(input, new Map())
    expect(differences(index.all[0], index.all[1]).length).toBeGreaterThan(0)
    expect(summarize(input, index, new Map()).held).toBe(1)
    expect(summarize(input, index, new Map([['0/1', 0]])).skipped).toBe(1)
    expect(summarize(input, index, new Map([['0/1', 'both']])).added).toBe(1)
  }
})
it('keeps a chain of partial matches separate, with a reference-only pair and reversible choices', async () => {
  const input = await prepare(await Promise.all([checked(sample(), '1'), checked(sample('b', ['2','3']), '2'),
    checked(sample('c', ['3','4']), '3')]), null, signal, noop)
  const index = indexRows(input, new Map())
  expect(index.matches(0)).toEqual({ strong: [1], hints: [2] })
  const choices = new Map<string, Choice>()
  const result = () => summarize(input, index, choices)
  expect(result().held).toBe(3)
  choices.set(pair(1, 0), 0).set(pair(1, 2), 2)
  expect(result()).toMatchObject({ added: 2, skipped: 1, images: 6 })
  choices.set(pair(1, 2), 'both')
  expect(result().results[1]).toContain('矛盾')
  choices.set(pair(1, 0), 'both')
  expect(result().added).toBe(3)
  choices.clear()
  expect(result().held).toBe(3)
})
async function scenario(rows: Snapshot[], local: Snapshot | null = null) {
  const parts = await Promise.all(rows.map((row, i) => checked(row, String(i))))
  const input = await prepare(parts, local, signal, noop)
  const index = indexRows(input, new Map())
  const choices = new Map<string, Choice>()
  return { choices, result: () => summarize(input, index, choices) }
}

it('holds a skip until its winner is added, including after reversing the chain', async () => {
  const { choices, result } = await scenario([sample(), sample('b', ['2','3']), sample('c', ['3','4'])])
  choices.set('0/1', 1).set('1/2', 2)
  expect(result().results).toEqual([expect.stringMatching(/^保留/), '保留（選択が矛盾）', '追加予定'])
  expect(result()).toMatchObject({ held: 2, added: 1, skipped: 0, images: 3 })
  choices.delete('1/2')
  expect(result()).toMatchObject({ held: 3, added: 0, skipped: 0, required: 0 })
  choices.set('1/2', 1)
  expect(result().results).toEqual(['見送り', '追加予定', '見送り'])
  choices.set('0/1', 0)
  expect(result().results).toEqual(['追加予定', '保留（選択が矛盾）', expect.stringMatching(/^保留/)])
  choices.delete('1/2')
  expect(result()).toMatchObject({ added: 1, held: 2, skipped: 0 })
})

it('holds cycles and requires every selected winner to remain, independent of order', async () => {
  const { choices, result } = await scenario([sample(), sample('b'), sample('c')])
  choices.set('0/2', 0).set('1/2', 2).set('0/1', 1)
  expect(result()).toMatchObject({ held: 3, skipped: 0, added: 0 })
  choices.set('0/2', 2)
  expect(result()).toMatchObject({ held: 2, skipped: 0, added: 1 })
  choices.set('1/2', 'both')
  expect(result().results).toEqual(['見送り', '追加予定', '追加予定'])
})

it('accounts for every candidate and retains every winner behind a skip in all 64 triangle choices', async () => {
  const { choices, result } = await scenario([sample(), sample('b'), sample('c')])
  const edges = [[0, 1], [1, 2], [0, 2]]
  for (let pattern = 0; pattern < 64; pattern++) {
    choices.clear()
    edges.forEach(([i, j], k) => {
      const answer = (pattern >> (2 * k)) & 3
      if (answer) choices.set(pair(i, j), answer === 3 ? 'both' : answer === 1 ? i : j)
    })
    const { results, added, held, skipped, identical, images } = result()
    expect(added + held + skipped + identical).toBe(3)
    expect(images).toBe(3 * added)
    results.forEach((status, i) => {
      if (status !== '見送り') return
      for (const j of [0, 1, 2]) {
        if (i === j) continue
        expect(choices.get(pair(i, j))).toBe(j)
        expect(results[j]).toBe('追加予定')
      }
    })
  }
})

it('counts exact copies only when their representative is retained', async () => {
  const { choices, result } = await scenario([sample(), sample(), sample('b')])
  expect(result()).toMatchObject({ held: 3, identical: 0 })
  choices.set('0/2', 2)
  expect(result()).toMatchObject({ held: 1, identical: 0, skipped: 1, added: 1 })
  choices.set('0/2', 0)
  expect(result().results).toEqual(['追加予定', '完全一致', '見送り'])
  choices.clear()
  expect(result()).toMatchObject({ held: 3, identical: 0 })
})

it('always retains saved receipts but never substitutes them for an unconfirmed winner', async () => {
  const { choices, result } = await scenario([sample(), sample('b', ['2','3']), sample('c', ['3','4'])], sample())
  choices.set('0/2', 0).set('2/3', 2)
  expect(result().results).toEqual(['完全一致', '保留（選択が矛盾）', expect.stringMatching(/^保留/)])
  choices.set('2/3', 3)
  expect(result().results).toEqual(['完全一致', '見送り', '追加予定'])
})

it('only hints on complete date/shop/amount, never excludes or holds for these alone', async () => {
  for (const date of [null, '2026-12-20']) {
    const s = sample('b', ['4'])
    s.receipts[0].purchaseDate = date
    const input = await prepare([await checked(s)], sample(), signal, noop)
    const index = indexRows(input, new Map())
    expect(index.matches(1).hints.length).toBe(date ? 1 : 0)
    expect(summarize(input, index, new Map()).added).toBe(1)
  }
})
it('re-evaluates exact matches after either kind of category conflict without mutating the source', async () => {
  for (const c of [{ ...food, categoryId: 'other' }, { ...food, name: '食品' }]) {
    const local = sample(), candidate = sample()
    local.categories.push(food)
    local.receipts[0].categoryId = food.categoryId
    candidate.categories.push(c)
    candidate.receipts[0].categoryId = c.categoryId
    const input = await prepare([await checked(candidate)], local, signal, noop)
    function plan(choice: { target?: string; name?: string }) {
      const resolved = classify(input.existing, input.categories, new Map([[categoryKey(c), choice]])).resolved
      return summarize(input, indexRows(input, resolved), new Map())
    }
    expect(plan({}).held).toBe(1)
    expect(plan({ name: '食費' }).held).toBe(1)
    expect(plan({ target: categoryKey(food) }).identical).toBe(1)
    expect(plan({ name: '別分類' }).held).toBe(1)
    expect(local.categories[0].name).toBe('食費')
    expect(candidate.receipts[0].categoryId).toBe(c.categoryId)
  }
})
it('does not report equal finishes as different for another ID, and does not hash unrelated displays', async () => {
  const local = sample()
  const input = await prepare([await checked(sample('b'))], local, signal, noop)
  const index = indexRows(input, new Map())
  expect(index.matches(1).strong).toEqual([0])
  expect(differences(index.all[0], index.all[1])).toEqual(['レシートID'])
  expect(summarize(input, index, new Map()).held).toBe(1)
  local.assets[2].blob.arrayBuffer = () => { throw Error('unrelated display') }
  const fresh = sample('c', ['another'])
  fresh.receipts[0].merchant = '別店舗'
  const next = await prepare([await checked(fresh)], local, signal, noop)
  expect(summarize(next, indexRows(next, new Map()), new Map())).toMatchObject({ added: 1, held: 0, images: 2 })
})
it('rejects incomplete sets, broken local references and aborted reads', async () => {
  const p = await checked(sample())
  const s = sample()
  s.assets.pop()
  await expect(prepare([p], s, signal, noop)).rejects.toThrow(/対応/)
  const controller = new AbortController()
  await expect(prepare([p], sample(), controller.signal, () => controller.abort())).rejects.toMatchObject({ name: 'AbortError' })
  p.manifest.totalParts = 2
  p.manifest.totalCount = 2
  await expect(prepare([p], null, signal, noop)).rejects.toThrow(/不足/)
})
it('keeps trash out of current counts and holds matching IDs or segments even when both is selected', async () => {
  const local = sample()
  local.receipts[0].trashedAt = createdAt
  local.receipts[0].trashRevision = 2
  for (const s of [sample(), sample('a', ['x']), sample('b', ['2','3'])]) {
    const input = await prepare([await checked(s)], local, signal, noop)
    expect(input.saved).toHaveLength(0)
    const index = indexRows(input, new Map())
    expect(index.matches(0).strong).toEqual([1])
    expect(index.all[1].inTrash).toBe(true)
    const plan = summarize(input, index, new Map([['0/1', 'both']]))
    expect(plan).toMatchObject({ added: 0, held: 1, skipped: 0, identical: 0 })
    expect(plan.results[0]).toContain('ゴミ箱')
  }
  const input = await prepare([await checked(sample('b', ['x']))], local, signal, noop)
  expect(summarize(input, indexRows(input, new Map()), new Map()).added).toBe(1)
})
it('handles 1000 repeated originals without expanding candidate blobs or storing a matrix of pairs', async () => {
  const parts = await Promise.all(Array.from({ length: 1000 }, (_, i) => checked(sample(String(i)), String(i))))
  const input = await prepare(parts, null, signal, noop)
  const index = indexRows(input, new Map())
  expect(index.matches(0).strong).toHaveLength(999)
  expect(summarize(input, index, new Map()).held).toBe(1000)
})

it('選択した一式と番号のみ比較し、未選択分の分類・重複を持ち込まない', async () => {
  const a = sample()
  const b = sample()
  b.categories.push(food)
  b.receipts[0].categoryId = food.categoryId
  const parts = [await checked(a, 'first'), await checked(b, 'second')]
  const choice = new Set([JSON.stringify(['first', 'a'])])
  const input = await prepare(parts, null, signal, noop, choice)
  expect(input.categories).toEqual([])
  expect(input.incoming).toHaveLength(1)
  expect(summarize(input, indexRows(input, new Map()), new Map()).added).toBe(1)
  await expect(prepare(parts, null, signal, noop, new Set())).rejects.toThrow()
  await expect(prepare(parts, null, signal, noop, new Set(['bad']))).rejects.toThrow()
})

it('同じ版の取込記録は現地編集後も有効。復元先の消失や原本の違いは要確認', async () => {
  const p = await checked(sample())
  const { sourceKey } = (await prepare([p], null, signal, noop)).incoming[0]
  const local = sample('remapped')
  local.ledger = [[sourceKey, 'remapped']]
  local.receipts[0].restoreKeys = [sourceKey]
  local.receipts[0].merchant = '変更後'
  const result = async (data: Snapshot) => {
    const input = await prepare([p], data, signal, noop)
    return summarize(input, indexRows(input, new Map()), new Map())
  }
  expect(await result(local)).toMatchObject({ added: 0, identical: 1 })
  local.assets[0].blob = new Blob(['3'], { type: 'image/png' })
  expect(await result(local)).toMatchObject({ added: 0, held: 1 })
  const empty = { ...local, receipts: [], versions: [], assets: [] }
  expect(await result(empty)).toMatchObject({ added: 0, held: 1 })
})

it('復元先でIDが変わっても元のIDを維持し、台帳の不一致と原本の順番違いを拒否する', async () => {
  const input = [await checked(sample())]
  const local = sample('renamed', undefined, 'local')
  const links = [{ sourceId: 'a', localId: 'renamed', restoreKey: 'key', revision: 1, image: 'localv' }]
  const r = local.receipts[0]
  r.restoreKeys = ['key']
  r.revision++
  r.memo = '更新'
  await expect(buildUpdate(input, local, links, signal)).rejects.toThrow('対応')
  local.ledger = [['key', 'renamed']]
  const result = await buildUpdate(input, local, links, signal)
  expect(result.data.receipts[0]).toMatchObject({ receiptId: 'a', memo: '更新', originalAssetIds: ['device0', 'device1'] })
  expect(input[0].data.receipts[0].memo).toBeNull()
  r.originalAssetIds.reverse()
  await expect(buildUpdate(input, local, links, signal)).rejects.toThrow('対応')
})
