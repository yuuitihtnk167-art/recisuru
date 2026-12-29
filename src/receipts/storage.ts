export type ReceiptFields = {
  purchaseDate: string | null
  merchant: string | null
  totalYen: number | null
  memo: string | null
}

export type Receipt = ReceiptFields & {
  datasetId: string
  receiptId: string
  dateKey: string
  categoryId: string | null
  categoryKey: string
  createdAt: string
  updatedAt: string
  revision: number
  originalAssetIds: string[]
  currentImageVersionId: string
  previousImageVersionId: string | null
  thumbnailAssetId: string | null
}

type Category = { name: string }
export type ActiveDataset = { key: 'activeDataset'; datasetId: string; revision: number }
export type AssetDraft = {
  assetId: string
  role: 'original' | 'segment' | 'corrected' | 'composite' | 'thumbnail'
  width: number
  height: number
  blob: Blob
}
export type Asset = AssetDraft & { datasetId: string; receiptId: string; mimeType: string; byteLength: number; createdAt: string }

export type ReceiptDraft = {
  receiptId: string
  imageVersionId: string
  fields: ReceiptFields
  sources: AssetDraft[]
  display: AssetDraft[]
  thumbnail: AssetDraft
  recipe?: ImageRecipe
}

export type ImageRecipe = { kind: 'sample' } | {
  kind: 'capture'
  guideWidth?: number
  imported?: boolean
  finish: {
    rect: { top: number; bottom: number; left: number; right: number }
    x: number
    y: number
    scale: number
    angle: number
  } | null
  seams: { fraction: number; cut?: number; x: number; scale: number; rotation: number; pivot?: number }[]
}

export type ImageVersion = {
  datasetId: string
  receiptId: string
  imageVersionId: string
  createdAt: string
  sourceAssetIds: string[]
  displayAssetIds: string[]
  thumbnailAssetId?: string
  displayDimensions?: { width: number; height: number }[]
  recipeVersion: 1
  recipe: ImageRecipe
}

type PageToken = { datasetId: string; revision: number; group: 'dated' | 'undated'; key?: IDBValidKey }
export type ReceiptPage = { entries: Receipt[]; next?: PageToken }
export type SortOrder = 'newest' | 'oldest'
export class ReceiptConflict extends Error {}
export class ReceiptListChanged extends Error {}
export class ReceiptStorageAccessError extends Error {}

function request<T>(value: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    value.onsuccess = () => resolve(value.result)
    value.onerror = () => reject(value.error)
  })
}

export const databaseName = import.meta.env.MODE === 'pixel' ? 'recisuru-p13-dummy' : 'recisuru'

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(databaseName, 1)
    let blocked = false
    opening.onupgradeneeded = () => {
      const db = opening.result
      const receipts = db.createObjectStore('receipts', { keyPath: ['datasetId', 'receiptId'] })
      receipts.createIndex('byDate', ['datasetId', 'dateKey', 'createdAt', 'receiptId'])
      receipts.createIndex('byCategoryDate', ['datasetId', 'categoryKey', 'dateKey', 'createdAt', 'receiptId'])
      db.createObjectStore('categories', { keyPath: ['datasetId', 'categoryId'] })
        .createIndex('byName', ['datasetId', 'nameKey'], { unique: true })
      db.createObjectStore('imageVersions', { keyPath: ['datasetId', 'imageVersionId'] })
        .createIndex('byReceipt', ['datasetId', 'receiptId'])
      db.createObjectStore('imageAssets', { keyPath: ['datasetId', 'assetId'] })
        .createIndex('byReceipt', ['datasetId', 'receiptId'])
      const initial: ActiveDataset = { key: 'activeDataset', datasetId: crypto.randomUUID(), revision: 0 }
      db.createObjectStore('meta', { keyPath: 'key' }).add(initial)
    }
    opening.onblocked = () => {
      blocked = true
      reject(new ReceiptStorageAccessError('別のタブで保存領域を使用しています。タブを閉じてから再読み込みしてください。'))
    }
    opening.onerror = () => reject(opening.error?.name === 'VersionError'
      ? new ReceiptStorageAccessError('この保存データを開くには最新版のレシスルが必要です。アプリを更新してください。')
      : opening.error)
    opening.onsuccess = () => {
      const db = opening.result
      db.onversionchange = () => db.close()
      if (blocked) db.close()
      else resolve(db)
    }
  })
}

async function transact<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction, active: ActiveDataset) => Promise<T>) {
  const db = await openDatabase()
  try {
    const tx = db.transaction([...stores, 'meta'], mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('保存処理が中断されました。'))
    })
    void done.catch(() => {})
    try {
      const active = await request<ActiveDataset | undefined>(tx.objectStore('meta').get('activeDataset'))
      if (!active) throw new Error('保存領域を確認できません。')
      const result = await work(tx, active)
      await done
      return result
    } catch (error) {
      try { tx.abort() } catch { /* The transaction may already have finished. */ }
      await done.catch(() => {})
      throw error
    }
  } finally {
    db.close()
  }
}

function validated(fields: ReceiptFields): ReceiptFields {
  const { purchaseDate, merchant, totalYen, memo } = fields
  if (purchaseDate !== null) {
    const date = new Date(`${purchaseDate}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) || !Number.isFinite(date.valueOf())
      || date.toISOString().slice(0, 10) !== purchaseDate || purchaseDate.startsWith('0000')) {
      throw new Error('購入日は実在する日付を入力してください。')
    }
  }
  if (totalYen !== null && !Number.isSafeInteger(totalYen)) throw new Error('金額は円単位の整数で入力してください。')
  return { purchaseDate, merchant: merchant?.trim() || null, totalYen, memo: memo?.trim() || null }
}

function bump(tx: IDBTransaction, active: ActiveDataset) {
  tx.objectStore('meta').put({ ...active, revision: active.revision + 1 })
}

export async function saveReceipt(draft: ReceiptDraft) {
  const fields = validated(draft.fields)
  const assets = [...draft.sources, ...draft.display, draft.thumbnail]
  if (!draft.sources.length || !draft.display.length || new Set(assets.map((asset) => asset.assetId)).size !== assets.length
    || assets.some(({ blob, width, height }) => !blob.size || !blob.type.startsWith('image/') || width < 1 || height < 1)) {
    throw new Error('保存する画像を確認できません。')
  }
  return transact(['receipts', 'imageVersions', 'imageAssets'], 'readwrite', async (tx, active) => {
    const { datasetId } = active
    const { receiptId, imageVersionId } = draft
    const store = tx.objectStore('receipts')
    const existing = await request<Receipt | undefined>(store.get([datasetId, receiptId]))
    if (existing?.currentImageVersionId === imageVersionId && existing.purchaseDate === fields.purchaseDate
      && existing.merchant === fields.merchant && existing.totalYen === fields.totalYen && existing.memo === fields.memo) return existing
    if (existing) throw new ReceiptConflict('このレシートは既に登録されています。')
    const createdAt = new Date().toISOString()
    const sourceAssetIds = draft.sources.map((asset) => asset.assetId)
    const version: ImageVersion = {
      datasetId, receiptId, imageVersionId, createdAt, sourceAssetIds, displayAssetIds: draft.display.map((asset) => asset.assetId),
      displayDimensions: draft.display.map(({ width, height }) => ({ width, height })),
      recipeVersion: 1, recipe: draft.recipe ?? { kind: 'sample' }, thumbnailAssetId: draft.thumbnail.assetId,
    }
    const receipt: Receipt = {
      ...fields, datasetId, receiptId, dateKey: fields.purchaseDate ?? '', categoryId: null, categoryKey: '',
      createdAt, updatedAt: createdAt, revision: 1, originalAssetIds: sourceAssetIds, currentImageVersionId: imageVersionId,
      previousImageVersionId: null, thumbnailAssetId: draft.thumbnail.assetId,
    }
    const images = tx.objectStore('imageAssets')
    for (const asset of assets) {
      const record: Asset = { ...asset, datasetId, receiptId, createdAt, mimeType: asset.blob.type, byteLength: asset.blob.size }
      images.add(record)
    }
    tx.objectStore('imageVersions').add(version)
    store.add(receipt)
    bump(tx, active)
    return receipt
  })
}

type Revision = Pick<ReceiptDraft, 'display' | 'thumbnail' | 'imageVersionId'> & { recipe: ImageRecipe }

export function reviseImage(previous: Receipt, draft: Revision) {
  const assets = [...draft.display, draft.thumbnail]
  if (!draft.display.length || draft.thumbnail.role !== 'thumbnail' ||
    draft.display.some(a => a.role !== 'corrected' && a.role !== 'composite') ||
    assets.some(a => !a.blob.size || a.width < 1 || a.height < 1 || !a.blob.type.startsWith('image/'))) {
    throw new Error('保存する画像を確認できません。')
  }
  return transact(['receipts', 'imageAssets', 'imageVersions'], 'readwrite', async (tx, active) => {
    const { datasetId } = active
    const { receiptId } = previous
    const receipts = tx.objectStore('receipts'), images = tx.objectStore('imageAssets')
    const versions = tx.objectStore('imageVersions')
    const current = await request<Receipt | undefined>(receipts.get([datasetId, receiptId]))
    if (!current || previous.datasetId !== datasetId || previous.revision !== current.revision
      || previous.currentImageVersionId !== current.currentImageVersionId) {
      throw new ReceiptConflict('別のタブで変更されました。最新の内容を確認してください。')
    }
    const history = await request<ImageVersion[]>(versions.index('byReceipt').getAll([datasetId, receiptId]))
    const prior = history.find(v => v.imageVersionId === current.currentImageVersionId)
    if (!prior) throw new Error('保存済みの画像版が見つかりません。')
    const createdAt = new Date().toISOString()
    for (const asset of assets) {
      await request(images.add({ ...asset, datasetId, receiptId, createdAt,
        mimeType: asset.blob.type, byteLength: asset.blob.size }))
    }
    const next: ImageVersion = {
      datasetId, receiptId, createdAt, imageVersionId: draft.imageVersionId, recipeVersion: 1,
      recipe: draft.recipe, sourceAssetIds: current.originalAssetIds, thumbnailAssetId: draft.thumbnail.assetId,
      displayAssetIds: draft.display.map(a => a.assetId),
      displayDimensions: draft.display.map(({ width, height }) => ({ width, height })),
    }
    await request(versions.add(next))
    // Receipts saved before P11 kept the thumbnail on the receipt alone.
    if (!prior.thumbnailAssetId && current.thumbnailAssetId) {
      prior.thumbnailAssetId = current.thumbnailAssetId
      versions.put(prior)
    }
    const obsolete = history.find(v => v.imageVersionId === current.previousImageVersionId && v !== prior)
    if (obsolete) {
      const retained = new Set([...history.filter(v => v !== obsolete), next].flatMap(v =>
        [...v.sourceAssetIds, ...v.displayAssetIds, v.thumbnailAssetId]))
      for (const id of [...obsolete.displayAssetIds, obsolete.thumbnailAssetId]) {
        if (!id || retained.has(id)) continue
        const asset = await request<Asset | undefined>(images.get([datasetId, id]))
        if (asset?.receiptId === receiptId && asset.role !== 'original' && asset.role !== 'segment') {
          images.delete([datasetId, id])
        }
      }
      versions.delete([datasetId, obsolete.imageVersionId])
    }
    const receipt: Receipt = { ...current, previousImageVersionId: prior.imageVersionId,
      currentImageVersionId: next.imageVersionId, thumbnailAssetId: draft.thumbnail.assetId,
      updatedAt: createdAt, revision: current.revision + 1 }
    receipts.put(receipt)
    bump(tx, active)
    return receipt
  })
}

export async function updateReceipt(previous: Receipt, input: ReceiptFields) {
  const fields = validated(input)
  return transact(['receipts'], 'readwrite', async (tx, active) => {
    const store = tx.objectStore('receipts')
    const current = await request<Receipt | undefined>(store.get([active.datasetId, previous.receiptId]))
    if (!current || active.datasetId !== previous.datasetId || current.revision !== previous.revision) {
      throw new ReceiptConflict('別のタブで変更されました。最新の内容を確認してください。')
    }
    const receipt: Receipt = { ...current, ...fields, dateKey: fields.purchaseDate ?? '',
      updatedAt: new Date().toISOString(), revision: current.revision + 1 }
    store.put(receipt)
    bump(tx, active)
    return receipt
  })
}

export function getReceipt(id: string) {
  return transact(['receipts', 'imageVersions', 'categories'], 'readonly', async (tx, { datasetId }) => {
    const receipt = await request<Receipt | undefined>(tx.objectStore('receipts').get([datasetId, id]))
    if (!receipt) return undefined
    const version = await request<ImageVersion | undefined>(tx.objectStore('imageVersions').get([datasetId, receipt.currentImageVersionId]))
    const category = receipt.categoryId
      ? await request<Category | undefined>(tx.objectStore('categories').get([datasetId, receipt.categoryId])) : undefined
    return { receipt, version: version?.receiptId === id ? version : undefined, category: category?.name }
  })
}

export function getAsset(receipt: Receipt, assetId: string) {
  return transact(['imageAssets'], 'readonly', async (tx, { datasetId }) => {
    if (receipt.datasetId !== datasetId) return undefined
    const asset = await request<Asset | undefined>(tx.objectStore('imageAssets').get([datasetId, assetId]))
    return asset?.receiptId === receipt.receiptId ? asset : undefined
  })
}

const pageSize = 12

function readPage(index: IDBIndex, range: IDBKeyRange, backwards: boolean, limit: number) {
  return new Promise<{ entries: Receipt[]; moreAfter?: IDBValidKey }>((resolve, reject) => {
    const entries: Receipt[] = []
    let key: IDBValidKey | undefined
    const search = index.openCursor(range, backwards ? 'prev' : 'next')
    search.onerror = () => reject(search.error)
    search.onsuccess = () => {
      const cursor = search.result
      if (!cursor) return resolve({ entries })
      if (entries.length === limit) return resolve({ entries, moreAfter: key })
      entries.push(cursor.value as Receipt)
      key = cursor.key
      cursor.continue()
    }
  })
}

export function listReceipts(order: SortOrder, token?: PageToken): Promise<ReceiptPage> {
  return transact(['receipts'], 'readonly', async (tx, { datasetId, revision }) => {
    if (token && (token.datasetId !== datasetId || token.revision !== revision)) throw new ReceiptListChanged()
    const index = tx.objectStore('receipts').index('byDate')
    let dated: Receipt[] = []
    if (token?.group !== 'undated') {
      const backwards = order === 'newest'
      const lower = [datasetId, '0'], upper = [datasetId, ':']
      const range = backwards ? IDBKeyRange.bound(lower, token?.key ?? upper, false, Boolean(token?.key))
        : IDBKeyRange.bound(token?.key ?? lower, upper, Boolean(token?.key), false)
      const result = await readPage(index, range, backwards, pageSize)
      dated = result.entries
      if (result.moreAfter) return { entries: dated, next: { datasetId, revision, group: 'dated', key: result.moreAfter } }
    }
    const key = token?.group === 'undated' ? token.key : undefined
    const range = IDBKeyRange.bound([datasetId, ''], key ?? [datasetId, '', []], false, Boolean(key))
    // A full dated page can continue with the undated group on the next read.
    if (dated.length === pageSize) {
      const exists = await request(index.getKey(range))
      return { entries: dated, next: exists ? { datasetId, revision, group: 'undated' } : undefined }
    }
    const rest = await readPage(index, range, true, pageSize - dated.length)
    return { entries: [...dated, ...rest.entries], next: rest.moreAfter ? { datasetId, revision, group: 'undated', key: rest.moreAfter } : undefined }
  })
}
