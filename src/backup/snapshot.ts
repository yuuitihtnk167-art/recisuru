import { databaseName, type ActiveDataset, type Asset, type ImageVersion, type Receipt } from '../receipts/storage'

type Category = { categoryId: string; name: string }
export type Snapshot = {
  active: ActiveDataset
  receipts: Receipt[]
  versions: ImageVersion[]
  assets: Asset[]
  categories: Category[]
  ledger?: [string, string][]
}

// Filter by ownership before partitioning. Keep unrelated orphan checks intact.
export function backupContents(data: Snapshot): Snapshot {
  const trash = new Set(data.receipts.filter(r => r.trashedAt).map(r => r.receiptId))
  if (!trash.size) return data
  const included = (item: { receiptId: string }) => !trash.has(item.receiptId)
  return { ...data, receipts: data.receipts.filter(included), versions: data.versions.filter(included),
    assets: data.assets.filter(included) }
}

function openExisting() {
  return new Promise<IDBDatabase | null>((resolve, reject) => {
    const req = indexedDB.open(databaseName)
    let missing = false
    req.onupgradeneeded = () => {
      missing = true
      req.transaction!.abort()
    }
    req.onerror = () => missing ? resolve(null) : reject(req.error)
    req.onsuccess = () => {
      if (req.result.version !== 1) {
        req.result.close()
        reject(new Error('未対応の保存形式です。アプリを更新してください。'))
      } else resolve(req.result)
    }
  })
}

// One read-only snapshot. Keep Blob references, never load all image bytes into JS.
export async function snapshot(staged?: ActiveDataset): Promise<Snapshot | null> {
  const db = await openExisting()
  if (!db) return null
  try {
    return await new Promise<Snapshot | null>((resolve, reject) => {
      const tx = db.transaction(['meta', 'receipts', 'categories', 'imageVersions', 'imageAssets'], 'readonly')
      const meta = tx.objectStore('meta').get('activeDataset')
      const ledger = tx.objectStore('meta').get('restoreLedger')
      tx.onabort = () => reject(tx.error ?? new Error('保存領域を確認できません。'))
      meta.onsuccess = () => {
        const active: ActiveDataset = staged ?? meta.result
        if (active?.pendingAudit && !staged) {
          tx.oncomplete = () => {
            void import('./restore').then(m => m.auditRestore(active)).then(() => snapshot()).then(resolve, reject)
          }
          return
        }
        if (!active?.datasetId || !Number.isSafeInteger(active.revision)) return tx.abort()
        const range = IDBKeyRange.bound([active.datasetId], [active.datasetId, []])
        const [receipts, categories, versions, assets] = ['receipts', 'categories', 'imageVersions', 'imageAssets']
          .map(name => tx.objectStore(name).getAll(range))
        tx.oncomplete = () => resolve({ active, ledger: ledger.result?.entries, receipts: receipts.result, categories: categories.result,
          versions: versions.result, assets: assets.result })
      }
    })
  } finally { db.close() }
}

export async function ensureCurrent(active: ActiveDataset) {
  const db = await openExisting()
  if (db) {
    try {
      const current = await new Promise<ActiveDataset | undefined>((resolve, reject) => {
        const tx = db.transaction('meta', 'readonly')
        const req = tx.objectStore('meta').get('activeDataset')
        tx.oncomplete = () => resolve(req.result)
        tx.onabort = () => reject(tx.error)
      })
      if (current?.datasetId === active.datasetId && current.revision === active.revision) return
    } finally { db.close() }
  }
  throw new Error('保存データが変わりました。画面を再読み込みし、全件を書き出し直してください。')
}

export type Part = { receipts: Receipt[]; versions: ImageVersion[]; assets: Asset[]; bytes: number }
export const extensions = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']])

export function partition(data: Snapshot, limit = 192 * 1024 * 1024) {
  const files = new Map(data.assets.map(a => [a.assetId, a]))
  const versions = new Map(data.versions.map(v => [v.imageVersionId, v]))
  const categories = new Set(data.categories.map(c => c.categoryId))
  const parts: Part[] = []
  const broken = () => new Error('画像・編集履歴・管理情報の対応を確認できません。書き出しを停止しました。')
  if (files.size !== data.assets.length || versions.size !== data.versions.length ||
    new Set(data.receipts.map(r => r.receiptId)).size !== data.receipts.length) throw broken()
  for (const receipt of data.receipts) {
    const { receiptId, originalAssetIds, previousImageVersionId, currentImageVersionId } = receipt
    if (!originalAssetIds.length || (receipt.categoryId !== null && !categories.has(receipt.categoryId))) throw broken()
    const assets = new Set<Asset>()
    function include(ids: string[], source: boolean) {
      for (const id of ids) {
        const a = files.get(id)
        if (!a || !/^[a-z0-9_-]+$/i.test(id) || a.receiptId !== receiptId || !extensions.has(a.mimeType)
          || !a.blob?.size || a.byteLength !== a.blob.size || a.mimeType !== a.blob.type
          || !(source ? ['original', 'segment'] : ['corrected', 'composite']).includes(a.role)) throw broken()
        assets.add(a)
      }
    }
    include(originalAssetIds, true)
    const history = [currentImageVersionId, ...(previousImageVersionId ? [previousImageVersionId] : [])].map(id => {
      const v = versions.get(id)
      if (!v || v.receiptId !== receiptId || !v.recipe || v.recipeVersion !== 1 ||
        !v.sourceAssetIds.length || !v.displayAssetIds.length) throw broken()
      versions.delete(id)
      include(v.sourceAssetIds, true)
      include(v.displayAssetIds, false)
      return v
    })
    let bytes = 0
    for (const a of assets) { files.delete(a.assetId); bytes += a.byteLength }
    if (bytes > limit) throw new Error('1件の画像が分冊上限を超えました。元データは保持されています。')
    let part = parts.at(-1)
    if (!part || part.bytes + bytes > limit || part.assets.length + assets.size > 10000) {
      part = { receipts: [], versions: [], assets: [], bytes: 0 }
      parts.push(part)
    }
    part.receipts.push(receipt)
    part.versions.push(...history)
    part.assets.push(...assets)
    part.bytes += bytes
  }
  if (versions.size || [...files.values()].some(a => a.role !== 'thumbnail')) throw broken()
  return parts
}
