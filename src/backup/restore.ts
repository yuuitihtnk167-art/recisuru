import { bindOrigins, type Origin } from './origins'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { ReceiptStorageAccessError, request, transact, type ActiveDataset, type Asset } from '../receipts/storage'
import { encodeReceiptImage } from '../receipts/receiptImages'
import { inspectZipHash } from './inspect'
import { canonical, categoryKey, classify, indexRows, summarize, type Choice, type Comparison, type Mapping } from './plan'
import { snapshot, partition, type Snapshot } from './snapshot'

const stores = ['receipts', 'categories', 'imageVersions', 'imageAssets']
const changed = '保存内容が変わりました。一覧に戻って比較し直してください。'
const damaged = '保存内容を確認できません。書き込みを停止しました。'
const range = (id: string) => IDBKeyRange.bound([id], [id, []])
const uuid = () => crypto.randomUUID()
const hash = (blob: Blob, signal: AbortSignal) => inspectZipHash(blob, { signal, progress: () => {} })

function checkBase(base: ActiveDataset | undefined, active: ActiveDataset) {
  if (base ? base.datasetId !== active.datasetId || base.revision !== active.revision : active.revision !== 0) {
    throw new Error(changed)
  }
}

async function thumbnail(asset: Asset) {
  const width = 144
  const height = Math.max(1, Math.min(width, Math.round(asset.height * width / asset.width)))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const bitmap = await createImageBitmap(asset.blob, { imageOrientation: 'from-image' })
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('縮小画像を作成できませんでした。')
    ctx.drawImage(bitmap, 0, 0, bitmap.width, Math.min(bitmap.height, height * bitmap.width / width), 0, 0, width, height)
    return await encodeReceiptImage(canvas, 'thumbnail')
  } finally { bitmap.close() }
}

// Sort by primary key so the in-memory plan and an IndexedDB readback are comparable.
async function fingerprint(data: Snapshot, signal: AbortSignal, expected?: Map<string, string>) {
  partition(data, Infinity)
  const state = sha256.create()
  function add(rows: unknown[], field: string) {
    const entries = rows.map(row => [String((row as Record<string, unknown>)[field]), canonical(row)])
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    state.update(new TextEncoder().encode(JSON.stringify(entries)))
  }
  add(data.receipts, 'receiptId')
  add(data.categories, 'categoryId')
  add(data.versions, 'imageVersionId')
  const records = []
  for (const { blob, ...asset } of data.assets) {
    signal.throwIfAborted()
    const digest = await hash(blob, signal)
    if (expected?.has(asset.assetId) && digest !== expected.get(asset.assetId)) throw new Error('画像が変わりました。ZIPを選び直してください。')
    records.push({ ...asset, digest })
  }
  add(records, 'assetId')
  return bytesToHex(state.digest())
}

// A crash after the atomic switch leaves the audit marker in place. All normal
// transactions must pass this same readback before writing to the new dataset.
export async function auditRestore(active: ActiveDataset) {
  const current = await snapshot(active)
  if (!current || !active.pendingAudit || await fingerprint(current, new AbortController().signal) !== active.pendingAudit) {
    throw new ReceiptStorageAccessError(damaged)
  }
  await transact([], 'readwrite', async (tx, actual) => {
    if (actual.datasetId !== active.datasetId || !actual.pendingAudit) return
    if (actual.pendingAudit !== active.pendingAudit) throw new ReceiptStorageAccessError(damaged)
    const { pendingAudit, ...verified } = actual
    await request(tx.objectStore('meta').put(verified))
  }, true)
}

function reserve(ids: Set<string>, preferred: string) {
  let id = preferred
  while (ids.has(id)) id = uuid()
  ids.add(id)
  return id
}

type Reporter = (message: string, committing?: boolean) => void

async function execute(input: Comparison, mapping: Map<string, Mapping>, choices: Map<string, Choice>,
  signal: AbortSignal, report: Reporter) {
  const { local } = input
  const { resolved } = classify(input.existing, input.categories, mapping)
  const index = indexRows(input, resolved)
  const summary = summarize(input, index, choices)
  const accepted = index.selected.filter((_, i) => summary.results[i] === '追加予定')
  if (!accepted.length) throw new Error('復元できるレシートがありません。')
  report('空き容量を確認中')
  const space = await navigator.storage?.estimate?.().catch(() => undefined)
  if (space?.quota !== undefined && space.usage !== undefined && space.quota - space.usage < summary.required) {
    throw new DOMException('容量不足', 'QuotaExceededError')
  }
  signal.throwIfAborted()
  const datasetId = uuid()
  const active: ActiveDataset = { key: 'activeDataset', datasetId, revision: (local?.active.revision ?? 0) + 1 }
  const data: Snapshot = {
    active,
    receipts: local?.receipts.map(r => ({ ...r, datasetId })) ?? [],
    assets: local?.assets.map(a => ({ ...a, datasetId })) ?? [],
    versions: local?.versions.map(v => ({ ...v, datasetId })) ?? [],
    categories: local?.categories.map(c => ({ ...c, datasetId })) ?? [],
  }
  const receiptIds = new Set(data.receipts.map(r => r.receiptId))
  const assetIds = new Set(data.assets.map(a => a.assetId))
  const versionIds = new Set(data.versions.map(v => v.imageVersionId))
  const categories = new Map(data.categories.map(c => [categoryKey(c), c.categoryId]))
  for (const c of resolved.values()) {
    const key = categoryKey(c)
    if (categories.has(key) || (!summary.categories.has(key) && !(input.full && accepted.length === input.incoming.length))) continue
    const categoryId = c.categoryId.startsWith('new:') ? uuid() : c.categoryId
    const category = { categoryId, name: c.name, nameKey: c.name, datasetId }
    data.categories.push(category)
    categories.set(key, categoryId)
  }
  const ledger = new Map(local?.ledger)
  const expected = new Map<string, string>()
  const restored: string[] = []
  const links = new Map<string, Origin[]>()
  const sources = new Map(input.incoming.map(row => [row.data, row.part!]))
  const used = new Set(accepted.map(row => row.data))
  for (const src of used) {
    const part = sources.get(src)!
    report('ZIPを再確認中　' + part.manifest.part + '冊目')
    if (await hash(part.file, signal) !== part.hash) throw new Error('ZIPが変わりました。選び直してください。')
  }
  const lookup = new Map([...used].map(src => [src, {
    assets: new Map(src.assets.map(a => [a.assetId, a])),
    versions: new Map(src.versions.map(v => [v.imageVersionId, v])),
    hashes: new Map(sources.get(src)!.manifest.files.slice(1).map(f => [f.assetId!, f.sha256])),
  }]))
  for (const [i, row] of accepted.entries()) {
    signal.throwIfAborted()
    report('復元の準備中　' + (i + 1) + ' / ' + accepted.length + '件')
    const { r, target } = row
    const source = lookup.get(row.data)!
    const receiptId = reserve(receiptIds, r.receiptId)
    const mapped = new Map<string, string>()
    function copy(id: string) {
      const known = mapped.get(id)
      if (known) return known
      const assetId = reserve(assetIds, id)
      mapped.set(id, assetId)
      expected.set(assetId, source.hashes.get(id)!)
      data.assets.push({ ...source.assets.get(id)!, datasetId, receiptId, assetId })
      return assetId
    }
    async function version(id: string) {
      const v = source.versions.get(id)!
      const imageVersionId = reserve(versionIds, id)
      const thumb = await thumbnail(source.assets.get(v.displayAssetIds[0])!)
      const thumbnailAssetId = reserve(assetIds, thumb.assetId)
      data.assets.push({ ...thumb, datasetId, receiptId, assetId: thumbnailAssetId,
        byteLength: thumb.blob.size, mimeType: thumb.blob.type, createdAt: v.createdAt })
      const next = { ...v, datasetId, receiptId, imageVersionId, thumbnailAssetId,
        sourceAssetIds: v.sourceAssetIds.map(copy), displayAssetIds: v.displayAssetIds.map(copy) }
      data.versions.push(next)
      return next
    }
    const current = await version(r.currentImageVersionId)
    const previous = r.previousImageVersionId ? await version(r.previousImageVersionId) : null
    const categoryId = target ? categories.get(categoryKey(target)) : null
    if (categoryId === undefined) throw new Error('カテゴリーを確認してください。')
    const restoreKeys = [...new Set([...(r.restoreKeys ?? []), row.sourceKey])]
    for (const key of restoreKeys) if (!ledger.has(key) || key === row.sourceKey) ledger.set(key, receiptId)
    data.receipts.push({ ...r, datasetId, receiptId, categoryId, categoryKey: categoryId ?? '', dateKey: r.purchaseDate ?? '',
      originalAssetIds: r.originalAssetIds.map(copy), currentImageVersionId: current.imageVersionId,
      previousImageVersionId: previous?.imageVersionId ?? null, thumbnailAssetId: current.thumbnailAssetId, restoreKeys })
    const origin = input.origins.get(row.part!.manifest.setId)!
    if (!links.has(origin)) links.set(origin, [])
    links.get(origin)!.push({ sourceId: r.receiptId, localId: receiptId, restoreKey: row.sourceKey,
      revision: r.revision, image: current.imageVersionId })
    restored.push(receiptId)
  }

  report('画像と編集履歴を照合中')
  const digest = await fingerprint(data, signal, expected)
  const owner = uuid()
  const stageKey = 'restore:' + datasetId
  let staged = false
  try {
    report('作業用の領域に保存中')
    await transact(stores, 'readwrite', async (tx, base) => {
      checkBase(local?.active, base)
      signal.throwIfAborted()
      await request(tx.objectStore('meta').add({ key: stageKey, owner }))
      const sets = [data.receipts, data.categories, data.versions, data.assets]
      for (const [i, name] of stores.entries()) {
        const store = tx.objectStore(name)
        for (const record of sets[i]) {
          signal.throwIfAborted()
          await request(store.add(record))
        }
      }
      signal.throwIfAborted()
    })
    staged = true
    report('保存結果を確認中')
    const written = await snapshot(active)
    if (!written || await fingerprint(written, signal) !== digest) throw new Error('保存結果が一致しません。')
    signal.throwIfAborted()
    report('復元を確定中', true)
    const pending = { ...active, pendingAudit: digest }
    await transact([], 'readwrite', async (tx, base) => {
      checkBase(local?.active, base)
      const meta = tx.objectStore('meta')
      if ((await request(meta.get(stageKey)))?.owner !== owner) throw new Error(changed)
      signal.throwIfAborted()
      await request(meta.put({ key: stageKey, previous: base.datasetId, restored, digest, committed: true }))
      await request(meta.put({ key: 'restoreLedger', entries: [...ledger] }))
      for (const [hash, records] of links) await bindOrigins(meta, hash, records)
      await request(meta.put(pending))
    })
    staged = false
    await auditRestore(pending)
    return restored
  } finally {
    // Never touch an active, previously committed or another tab's dataset.
    if (staged) await transact(stores, 'readwrite', async (tx, base) => {
      const meta = tx.objectStore('meta')
      if (base.datasetId === datasetId || (await request(meta.get(stageKey)))?.owner !== owner) return
      for (const name of stores) await request(tx.objectStore(name).delete(range(datasetId)))
      await request(meta.delete(stageKey))
    }).catch(() => {})
  }
}

export function restore(input: Comparison, mapping: Map<string, Mapping>, choices: Map<string, Choice>,
  signal: AbortSignal, report: Reporter) {
  const run = () => execute(input, mapping, choices, signal, report)
  if (!navigator.locks) return run()
  return navigator.locks.request('recisuru-restore', { ifAvailable: true }, lock => {
    if (!lock) throw new Error('別の画面で復元中です。完了後に比較し直してください。')
    return run()
  })
}
