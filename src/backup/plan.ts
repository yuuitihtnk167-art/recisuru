import { fingerprint } from './origins'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { groupParts, inspectZipHash, type CheckedPart } from './inspect'
import { ensureCurrent, partition, snapshot, type Snapshot } from './snapshot'

type Category = Snapshot['categories'][number]
export type Mapping = { target?: string; name?: string }
export const categoryKey = (c: Category) => JSON.stringify([c.categoryId, c.name])

// Keep the source category independent of the proposed destination. No real IDs are allocated.
export function classify(saved: Category[], incoming: Category[], choices: Map<string, Mapping>) {
  const available = [...saved]
  const resolved = new Map<string, Category>()
  const conflicts = []
  for (const c of incoming) {
    const key = categoryKey(c)
    const same = available.find(a => categoryKey(a) === key)
    if (same) {
      resolved.set(key, same)
      continue
    }
    if (!available.some(a => a.categoryId === c.categoryId || a.name === c.name)) {
      available.push(c)
      resolved.set(key, c)
      continue
    }
    const choice = choices.get(key)
    const options = available.slice()
    const name = choice?.name?.trim()
    let target = available.find(a => categoryKey(a) === choice?.target)
    if (name && !available.some(a => a.name === name) && !incoming.some(i => i.name === name)) {
      target = { categoryId: 'new:' + key, name }
      available.push(target)
    }
    if (target) resolved.set(key, target)
    conflicts.push({ key, c, options, target })
  }
  return { conflicts, resolved }
}

export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
}

function referenceKey(r: Snapshot['receipts'][number]) {
  return r.purchaseDate && r.merchant?.trim() && r.totalYen !== null
    ? JSON.stringify([r.purchaseDate, r.merchant, r.totalYen]) : null
}

function rows(data: Snapshot, hashes: Map<string, string>, part?: CheckedPart) {
  const assets = new Map(data.assets.map(a => [a.assetId, a]))
  const versions = new Map(data.versions.map(v => [v.imageVersionId, v]))
  const categories = new Map(data.categories.map(c => [c.categoryId, c]))
  return data.receipts.map(r => {
    const used = new Set<string>()
    function image(id: string) {
      used.add(id)
      const { assetId, datasetId, receiptId, blob, ...meta } = assets.get(id)!
      return { ...meta, sha256: hashes.get(id) }
    }
    function version(id: string) {
      const { imageVersionId, datasetId, receiptId, thumbnailAssetId, sourceAssetIds, displayAssetIds, ...meta } = versions.get(id)!
      return { ...meta, sources: sourceAssetIds.map(image), display: displayAssetIds.map(image) }
    }
    const { datasetId, dateKey, categoryKey: localCategoryKey, categoryId, thumbnailAssetId, originalAssetIds, trashRevision, trashedAt, restoreKeys,
      currentImageVersionId, previousImageVersionId, ...fields } = r
    const originals = originalAssetIds.map(image)
    const current = version(currentImageVersionId)
    const previous = previousImageVersionId ? version(previousImageVersionId) : null
    const category = categoryId === null ? null : categories.get(categoryId)!
    const content = canonical({ ...fields, originals, current, previous })
    const bytes = [...used].reduce((n, id) => n + assets.get(id)!.byteLength, 0)
    const reference = referenceKey(r)
    const sourceKey = bytesToHex(sha256(new TextEncoder().encode(canonical([data.active.datasetId, r.receiptId, content,
      category && categoryKey(category)]))))
    return { data, r, part, category, content, sourceKey, reference, bytes, images: used.size, inTrash: !part && !!trashedAt,
      original: originals.map(a => a.sha256), current, previous }
  })
}

export type Row = ReturnType<typeof rows>[number]
export type Comparison = Awaited<ReturnType<typeof prepare>>

export const selectionKey = (setId: string, receiptId: string) => JSON.stringify([setId, receiptId])

export async function prepare(parts: CheckedPart[], local: Snapshot | null, signal: AbortSignal,
  progress: (done: number, total: number) => void, selection?: Set<string>) {
  signal.throwIfAborted()
  const groups = groupParts(parts).sort((a, b) => a.m.setId < b.m.setId ? -1 : 1)
  if (!groups.length || groups.some(g => g.missing.length)) throw new Error('分冊が不足しています。')
  const candidates = groups.flatMap(g => g.list.flatMap(p =>
    rows(p.data, new Map(p.manifest.files.slice(1).map(f => [f.assetId!, f.sha256])), p)))
  const incoming = selection ? candidates.filter(row => selection.has(selectionKey(row.part!.manifest.setId, row.r.receiptId))) : candidates
  if (!incoming.length || (selection && selection.size !== incoming.length)) throw new Error('復元対象を選び直してください。')
  const ids = new Set(incoming.map(i => i.r.receiptId))
  const sizes = new Set(incoming.flatMap(i => i.current.sources.map(a => a.byteLength)))
  const hashes = new Map<string, string>()
  if (local) {
    partition(local, Infinity)
    // First identify possible partners. Only those need all images for accurate field differences.
    const references = new Set(incoming.map(i => i.reference).filter(Boolean))
    const originals = new Set(incoming.flatMap(i => i.original))
    for (const r of local.receipts) {
      const key = referenceKey(r)
      if (key && references.has(key)) ids.add(r.receiptId)
    }
    async function check(assets: Snapshot['assets'], discover: boolean) {
      const total = hashes.size + assets.length
      progress(hashes.size, total)
      for (const a of assets) {
        const hash = await inspectZipHash(a.blob, { signal, progress: () => {} })
        hashes.set(a.assetId, hash)
        if (discover && originals.has(hash)) ids.add(a.receiptId)
        progress(hashes.size, total)
        signal.throwIfAborted()
      }
    }
    await check(local.assets.filter(a => ['original', 'segment'].includes(a.role) && sizes.has(a.byteLength)), true)
    await check(local.assets.filter(a => a.role !== 'thumbnail' && ids.has(a.receiptId) && !hashes.has(a.assetId)), false)
  }
  const localRows = local ? rows(local, hashes) : []
  const saved = localRows.filter(r => !r.inTrash)
  const trash = localRows.filter(r => r.inTrash)
  const used = new Set(incoming.map(i => i.category && categoryKey(i.category)))
  const full = !local?.receipts.length && incoming.length === candidates.length
  const categories = groups.flatMap(g => g.list[0].data.categories)
    .filter(c => full || used.has(categoryKey(c)))
  const origins = new Map(groups.map(g => [g.m.setId, fingerprint(g.list.map(p => p.hash))]))
  return { local, full, origins, saved, trash, incoming, categories: [...new Map(categories.map(c => [categoryKey(c), c])).values()],
    existing: local?.categories ?? [], storedBytes: local?.assets.reduce((n, a) => n + a.byteLength, 0) ?? 0 }
}

export async function compare(parts: CheckedPart[], signal: AbortSignal, progress: (n: number, total: number) => void, selection?: Set<string>) {
  const local = await snapshot()
  const result = await prepare(parts, local, signal, progress, selection)
  if (local) await ensureCurrent(local.active)
  else if (await snapshot()) throw new Error('保存先が変わりました。')
  return result
}

function keys(row: Row) {
  return ['id:' + row.r.receiptId, ...new Set(row.original.filter(Boolean).map(h => 'image:' + h))]
}

// Use buckets instead of materializing all pairs when many originals are identical.
export function indexRows(input: Comparison, mappings: Map<string, Category>) {
  const buckets = new Map<string, number[]>()
  const exact = new Map<string, number>()
  // Trash can trigger review, but can never stand in for a retained receipt.
  const trashKeys = new Set(input.trash.flatMap(keys))
  const ledger = new Map(input.local?.ledger)
  const imported = new Map<string, number>()
  input.saved.forEach((row, i) => {
    for (const key of row.r.restoreKeys ?? []) {
      if (ledger.get(key) === row.r.receiptId) imported.set(key, i)
    }
  })
  const all = [...input.saved, ...input.incoming, ...input.trash].map((row, i) => {
    const category = row.part && row.category ? mappings.get(categoryKey(row.category)) : row.category
    const signature = row.content + (category ? categoryKey(category) : '')
    const prior = row.part ? imported.get(row.sourceKey) : undefined
    // A provenance record alone may not suppress a candidate. Edits always retain the ordered originals.
    const restored = prior !== undefined && canonical(input.saved[prior].original) === canonical(row.original) ? prior : undefined
    const missingTarget = !!row.part && ledger.has(row.sourceKey) && restored === undefined
    const duplicate = restored ?? (category === undefined || row.inTrash ? undefined : exact.get(signature))
    if (duplicate === undefined) {
      if (category !== undefined && !row.inTrash) exact.set(signature, i)
      for (const k of [...keys(row), ...(row.reference && !row.inTrash ? [row.reference] : [])]) {
        if (!buckets.has(k)) buckets.set(k, [])
        buckets.get(k)!.push(i)
      }
    }
    return { ...row, i, target: category, duplicate, restored, missingTarget, trashMatch: !!row.part && keys(row).some(k => trashKeys.has(k)) }
  })
  function matches(i: number) {
    const row = all[i]
    const strong = new Set(keys(row).flatMap(k => buckets.get(k) ?? []))
    strong.delete(i)
    const hints = (buckets.get(row.reference ?? '') ?? []).filter(j => j !== i && !strong.has(j))
    return { strong: [...strong], hints }
  }
  const requiresReview = (row: Row) => keys(row).some(k => (buckets.get(k)?.length ?? 0) > 1)
  return { all, matches, requiresReview, selected: all.slice(input.saved.length, input.saved.length + input.incoming.length) }
}

export type Index = ReturnType<typeof indexRows>
export type Choice = 'both' | number
export const pair = (i: number, j: number) => [Math.min(i, j), Math.max(i, j)].join('/')
export function summarize(input: Comparison, index: Index, choices: Map<string, Choice>) {
  let added = 0, identical = 0, skipped = 0, held = 0, images = 0, bytes = 0
  const categories = new Set<string>()
  const answered = new Set(choices.keys().flatMap(key => key.split('/').map(Number)))
  // An addition depends only on this row's answers. Resolve all additions before
  // checking exclusions, so a chain or cycle cannot justify its own skips.
  const retained = new Set(input.saved.map((_, i) => i))
  const provisional = index.selected.map(row => {
    const { i, duplicate, target } = row
    if (duplicate !== undefined) return '完全一致'
    if (row.trashMatch) return '保留（ゴミ箱に一致候補あり）'
    if (row.missingTarget && choices.get(pair(i, i)) !== 'both') return '保留（以前の復元先がありません）'
    const pending = !answered.has(i) && index.requiresReview(row)
    const strong = answered.has(i) ? index.matches(i).strong : []
    const answers = strong.map(j => choices.get(pair(i, j)))
    const skip = answers.some(a => typeof a === 'number' && a !== i)
    const conflict = skip && answers.some(a => a === i || a === 'both')
    if (target === undefined || pending || conflict || answers.includes(undefined)) {
      return conflict ? '保留（選択が矛盾）' : target === undefined ? '保留（分類未解決）' : '保留'
    }
    if (skip) return '見送り'
    retained.add(i)
    if (target) categories.add(categoryKey(target))
    added++
    images += row.images
    bytes += row.bytes
    return '追加予定'
  })
  const results = index.selected.map(({ i, duplicate }, offset) => {
    const status = provisional[offset]
    if (duplicate !== undefined) {
      if (!retained.has(duplicate)) {
        held++
        return '保留（完全一致の相手が追加予定外）'
      }
      identical++
    } else if (status === '見送り') {
      if (!index.matches(i).strong.every(j => retained.has(j))) {
        held++
        return '保留（残す相手が追加予定外）'
      }
      skipped++
    } else if (status !== '追加予定') held++
    return index.selected[offset].restored !== undefined ? '復元済み' : status
  })
  // Staging copy + images + allowance per receipt for thumbnails/metadata + 20% headroom.
  const required = added ? Math.ceil((input.storedBytes + bytes + (input.saved.length + input.trash.length + added) * 256 * 1024) * 1.2) : 0
  return { results, added, identical, skipped, held, images, required, categories }
}

export function differences(a: Row, b: Row) {
  const labels = { receiptId: 'レシートID', purchaseDate: '購入日', merchant: '店舗名', totalYen: '金額',
    memo: 'メモ', createdAt: '登録日時', updatedAt: '更新日時', revision: '更新番号' } as const
  const result: string[] = []
  for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
    if (a.r[key] !== b.r[key]) result.push(labels[key])
  }
  if (canonical(a.current.sources) !== canonical(b.current.sources)) result.push('原本・順序')
  if (canonical(a.current.display) !== canonical(b.current.display)) result.push('仕上がり')
  if (canonical(a.current.recipe) !== canonical(b.current.recipe)) result.push('編集条件')
  if (canonical(a.current) !== canonical(b.current)) result.push('現在版')
  if (canonical(a.previous) !== canonical(b.previous)) result.push('直前版・編集履歴')
  return result
}
