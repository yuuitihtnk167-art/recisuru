import { generation } from './archive'
import type { Asset, ImageVersion, Receipt } from '../receipts/storage'
import { groupParts, inspectPart, inspectZipHash, type CheckedPart } from './inspect'
import { fingerprint, readOrigins, type Origin } from './origins'
import { ensureCurrent, partition, snapshot, type Snapshot } from './snapshot'

const mismatch = () => new Error('復元元を確認できません。復元したZIPを全冊選んでください。旧版で復元した分は更新できません。')
const inconsistent = () => new Error('修正したレシートと元の画像の対応を確認できません。')
const hash = (blob: Blob, signal: AbortSignal) => inspectZipHash(blob, { signal, progress: () => {} })

export type UpdatePlan = Awaited<ReturnType<typeof buildUpdate>>

export async function prepareUpdate(files: File[], signal: AbortSignal, report: (message: string) => void) {
  if (!files.length || files.length > 1000) throw mismatch()
  const checked: CheckedPart[] = []
  for (const [i, file] of files.entries()) {
    checked.push(await inspectPart(file, signal, p => report((i + 1) + ' / ' + files.length + '冊　' + p.stage)))
  }
  const groups = groupParts(checked)
  if (groups.length !== 1) throw new Error('別のバックアップが混ざっています。元の一式だけを選んでください。')
  const group = groups[0]
  if (group.missing.length) throw new Error(group.missing.join('、') + '冊目が不足しています。全冊を選んでください。')
  const key = fingerprint(group.list.map(p => p.hash))
  signal.throwIfAborted()
  report('修正したレシートを確認中')
  const local = await snapshot()
  if (!local) throw mismatch()
  const links = await readOrigins(key)
  if (!links.length) throw mismatch()
  const result = await buildUpdate(group.list, local, links, signal)
  await ensureCurrent(local.active)
  signal.throwIfAborted()
  return result
}

// The ZIP, never the device library, defines membership, order and category IDs.
export async function buildUpdate(input: CheckedPart[], local: Snapshot, links: Origin[], signal: AbortSignal) {
  const groups = groupParts(input)
  if (groups.length !== 1 || groups[0].missing.length) throw mismatch()
  const { list, m } = groups[0]
  const source = list[0].data
  const base = local.active
  const originalHash = fingerprint(list.map(p => p.hash))
  const localRows = new Map(local.receipts.map(r => [r.receiptId, r]))
  const localAssets = new Map(local.assets.map(a => [a.assetId, a]))
  const localVersions = new Map(local.versions.map(v => [v.imageVersionId, v]))
  const ledger = new Map(local.ledger)
  const bySource = new Map(links.map(link => [link.sourceId, link]))
  if (bySource.size !== links.length || new Set(links.map(link => link.localId)).size !== links.length) throw inconsistent()
  const versions = new Map(list.flatMap(p => p.data.versions.map(v => [v.imageVersionId, v] as const)))
  const assets = new Map(list.flatMap(p => p.data.assets.map(a => [a.assetId, a] as const)))
  const expected = new Map(list.flatMap(p => p.manifest.files.slice(1).map(f => [f.assetId!, f.sha256] as const)))
  const changed: Receipt[] = []
  const nextLinks: Origin[] = []
  const data: Snapshot = {
    active: { key: 'activeDataset', datasetId: source.active.datasetId, revision: source.active.revision + 1 },
    categories: source.categories, receipts: [], versions: [], assets: [],
  }
  if (!Number.isSafeInteger(data.active.revision)) throw inconsistent()
  const parts: ReturnType<typeof partition> = []
  // Keep original part boundaries unless an edited receipt forces a further split.
  for (const part of list) {
    const bundle: Snapshot = { ...data, receipts: [], versions: [], assets: [] }
    const replaced = new Set<string>()
    for (const old of part.data.receipts) {
      signal.throwIfAborted()
      const link = bySource.get(old.receiptId)
      const current = link && localRows.get(link.localId)
      if (!link || !current || current.trashedAt) {
        bundle.receipts.push(old)
        if (link) nextLinks.push(link)
        continue
      }
      if (ledger.get(link.restoreKey) !== current.receiptId || !current.restoreKeys?.includes(link.restoreKey) ||
          current.revision < link.revision || old.revision !== link.revision) throw inconsistent()
      const imageChanged = current.currentImageVersionId !== link.image
      const fieldsChanged = (['merchant', 'totalYen', 'memo', 'purchaseDate'] as const).some(k => current[k] !== old[k])
      if (current.revision === link.revision || (!imageChanged && !fieldsChanged)) {
        if (current.revision === link.revision && (imageChanged || fieldsChanged)) throw inconsistent()
        bundle.receipts.push(old)
        nextLinks.push(link)
        continue
      }
      if (current.originalAssetIds.length !== old.originalAssetIds.length) throw inconsistent()
      for (const [i, id] of current.originalAssetIds.entries()) {
        const original = localAssets.get(id)
        if (!original || original.receiptId !== current.receiptId ||
            await hash(original.blob, signal) !== expected.get(old.originalAssetIds[i])) throw inconsistent()
      }
      const updated: Receipt = { ...old, merchant: current.merchant, memo: current.memo,
        totalYen: current.totalYen, purchaseDate: current.purchaseDate, dateKey: current.purchaseDate ?? '',
        revision: current.revision, updatedAt: current.updatedAt }
      if (imageChanged) {
        replaced.add(old.receiptId)
        const owner = { datasetId: old.datasetId, receiptId: old.receiptId }
        const used = new Map<string, Asset>()
        const copied = new Map<string, string>()
        for (const id of old.originalAssetIds) used.set(id, assets.get(id)!)
        async function copyVersion(id: string) {
          if (id === link!.image) {
            const prior = versions.get(old.currentImageVersionId)!
            bundle.versions.push(prior)
            for (const key of prior.displayAssetIds) used.set(key, assets.get(key)!)
            return prior.imageVersionId
          }
          const v = localVersions.get(id)
          if (!v || v.receiptId !== current!.receiptId ||
            JSON.stringify(v.sourceAssetIds) !== JSON.stringify(current!.originalAssetIds)) throw inconsistent()
          const displayAssetIds: string[] = []
          for (const localId of v.displayAssetIds) {
            let assetId = copied.get(localId)
            if (!assetId) {
              const a = localAssets.get(localId)
              if (!a || a.receiptId !== current!.receiptId || !['corrected', 'composite'].includes(a.role)) throw inconsistent()
              assetId = uniqueId(localId, assets)
              copied.set(localId, assetId)
              const item = { ...a, ...owner, assetId }
              used.set(assetId, item)
              assets.set(assetId, item)
              expected.set(assetId, await hash(a.blob, signal))
            }
            displayAssetIds.push(assetId)
          }
          const imageVersionId = uniqueId(id, versions)
          const next: ImageVersion = { ...v, ...owner, imageVersionId, thumbnailAssetId: undefined,
            sourceAssetIds: old.originalAssetIds, displayAssetIds }
          versions.set(imageVersionId, next)
          bundle.versions.push(next)
          return imageVersionId
        }
        updated.currentImageVersionId = await copyVersion(current.currentImageVersionId)
        updated.previousImageVersionId = current.previousImageVersionId ? await copyVersion(current.previousImageVersionId) : null
        bundle.assets.push(...used.values())
      }
      changed.push(updated)
      bundle.receipts.push(updated)
      nextLinks.push({ ...link, revision: current.revision, image: current.currentImageVersionId })
    }
    bundle.assets.push(...part.data.assets.filter(a => !replaced.has(a.receiptId)))
    bundle.versions.push(...part.data.versions.filter(v => !replaced.has(v.receiptId)))
    parts.push(...partition(bundle))
    data.receipts.push(...bundle.receipts)
    data.versions.push(...bundle.versions)
    data.assets.push(...bundle.assets)
  }
  if (nextLinks.length !== links.length || data.receipts.length !== m.totalCount) throw inconsistent()
  if (!changed.length) throw new Error('このバックアップに反映する修正はありません。')
  if (parts.length > 1000) throw new Error('更新版が分冊数の上限を超えます。')
  partition(data, Infinity)
  const nextGeneration = generation(m) + 1
  if (!Number.isSafeInteger(nextGeneration)) throw inconsistent()
  return { data, parts, base, expected, changed, links: nextLinks, name: list[0].file.name,
    nextGeneration, originals: list.map(p => ({ file: p.file, hash: p.hash, setId: p.manifest.setId, part: p.manifest.part })),
    key: 'recisuru.update.v1.' + originalHash + '.' + base.datasetId }
}

function uniqueId(id: string, items: Map<string, unknown>) {
  if (!items.has(id)) return id
  // Deterministic across reloads when resuming a multipart export.
  for (let i = 1; ; i++) {
    const candidate = 'updated_' + i + '_' + id.slice(-120)
    if (!items.has(candidate)) return candidate
  }
}
