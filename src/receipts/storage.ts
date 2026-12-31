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
  categoryKey?: string
  trashedAt?: string
  // Local concurrency token, separate from the backed-up content revision.
  trashRevision?: number
  restoreKeys?: string[]
  createdAt: string
  updatedAt: string
  revision: number
  originalAssetIds: string[]
  currentImageVersionId: string
  previousImageVersionId: string | null
  thumbnailAssetId: string | null
}

type Category = { name: string }
export type ActiveDataset = { key: 'activeDataset'; datasetId: string; revision: number; pendingAudit?: string }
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

type PageToken = { datasetId: string; revision: number; group: 'dated' | 'undated' | 'trash' | 'saved'; savedIds?: string[]; offset?: number; key?: IDBValidKey }
export type ReceiptPage = { entries: (Receipt & { categoryName?: string })[]; count: number; next?: PageToken; trashCount: number; active: ActiveDataset }
export type SortOrder = 'newest' | 'oldest' | 'saved'
export class ReceiptConflict extends Error {}
export class ReceiptListChanged extends Error {}
export class ReceiptStorageAccessError extends Error {}

export function request<T>(value: IDBRequest<T>) {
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

export async function transact<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction, active: ActiveDataset) => Promise<T>, auditing = false): Promise<T> {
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
      if (active.pendingAudit && !auditing) {
        await done
        const { auditRestore } = await import('../backup/restore')
        await auditRestore(active)
        return transact(stores, mode, work)
      }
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

export function validated(fields: ReceiptFields): ReceiptFields {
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
    if (existing?.trashedAt) throw new ReceiptConflict('このレシートはゴミ箱にあります。')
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

export function reviseImage(previous: Receipt, draft: Revision, input?: ReceiptFields) {
  const fields = input && validated(input)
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
    assertCurrent(current, previous, false)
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
    const receipt: Receipt = { ...current, ...fields, dateKey: fields ? fields.purchaseDate ?? '' : current.dateKey,
      previousImageVersionId: prior.imageVersionId,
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
    assertCurrent(current, previous, false)
    const receipt: Receipt = { ...current, ...fields, dateKey: fields.purchaseDate ?? '',
      updatedAt: new Date().toISOString(), revision: current.revision + 1 }
    store.put(receipt)
    bump(tx, active)
    return receipt
  })
}

function assertCurrent(current: Receipt | undefined, previous: Receipt, trash: boolean): asserts current is Receipt {
  if (!current || current.datasetId !== previous.datasetId || current.revision !== previous.revision
    || current.currentImageVersionId !== previous.currentImageVersionId || current.createdAt !== previous.createdAt
    || current.trashRevision !== previous.trashRevision || current.trashedAt !== previous.trashedAt
    || Boolean(current.trashedAt) !== trash) {
    throw new ReceiptConflict('別のタブで変更されました。最新の内容を確認してください。')
  }
}

export type TrashAction = 'move' | 'restore' | 'purge'

// The v1 byDate index already separates ISO purchase dates and the empty key.
// A disjoint key range supports paging by deletion time without a DB upgrade.
const trashPrefix = 'trash:'

export function changeTrash(previous: Receipt, action: TrashAction) {
  const stores = action === 'purge' ? ['receipts', 'imageVersions', 'imageAssets'] : ['receipts']
  return transact(stores, 'readwrite', async (tx, active) => {
    const store = tx.objectStore('receipts')
    const key = [active.datasetId, previous.receiptId]
    const current = await request<Receipt | undefined>(store.get(key))
    assertCurrent(current, previous, action !== 'move')
    if (action === 'purge') {
      await purgeOwned(tx, current)
      store.delete(key)
    } else {
      current.trashRevision = active.revision + 1
      if (action === 'move') {
        current.trashedAt = new Date().toISOString()
        current.dateKey = trashPrefix + current.trashedAt
        delete current.categoryKey
      } else {
        delete current.trashedAt
        current.dateKey = current.purchaseDate ?? ''
        current.categoryKey = current.categoryId ?? ''
      }
      store.put(current)
    }
    bump(tx, active)
  })
}

async function purgeOwned(tx: IDBTransaction, { datasetId, receiptId }: Receipt) {
  const versions = tx.objectStore('imageVersions')
  const assets = tx.objectStore('imageAssets')
  const range = IDBKeyRange.bound([datasetId], [datasetId, []])
  // Read keys only for images, including old thumbnails not referenced by the current version.
  const keys = await request(assets.index('byReceipt').getAllKeys([datasetId, receiptId]))
  const owned = new Set(keys.map(key => (key as string[])[1]))
  const history: ImageVersion[] = await request(versions.getAll(range))
  const versionIds = new Set(history.filter(v => v.receiptId === receiptId).map(v => v.imageVersionId))
  const receipts: Receipt[] = await request(tx.objectStore('receipts').getAll(range))
  const shared = (id: string | null | undefined) => !!id && owned.has(id)
  if (receipts.some(r => r.receiptId !== receiptId && (r.originalAssetIds.some(shared) || shared(r.thumbnailAssetId)
      || versionIds.has(r.currentImageVersionId) || (r.previousImageVersionId && versionIds.has(r.previousImageVersionId))))
    || history.some(v => v.receiptId !== receiptId && (v.sourceAssetIds.some(shared)
      || v.displayAssetIds.some(shared) || shared(v.thumbnailAssetId)))) {
    throw new ReceiptConflict('別のレシートが画像や履歴を参照しているため、削除を中止しました。')
  }
  for (const key of keys) assets.delete(key)
  for (const id of versionIds) versions.delete([datasetId, id])
}

export function getReceipt(id: string, trash = false) {
  return transact(['receipts', 'imageVersions', 'categories'], 'readonly', async (tx, { datasetId }) => {
    const receipt = await request<Receipt | undefined>(tx.objectStore('receipts').get([datasetId, id]))
    if (!receipt || Boolean(receipt.trashedAt) !== trash) return undefined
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

export function isPageCurrent(page: ReceiptPage) {
  return transact([], 'readonly', async (_, { datasetId, revision }) =>
    page.active.datasetId === datasetId && page.active.revision === revision)
}

export function listReceipts(order: SortOrder, token?: PageToken, trash = false, savedReceiptId?: string): Promise<ReceiptPage> {
  return transact(['receipts', 'categories'], 'readonly', async (tx, active) => {
    const { datasetId, revision } = active
    if (token && (token.datasetId !== datasetId || token.revision !== revision)) throw new ReceiptListChanged()
    const index = tx.objectStore('receipts').index('byDate')
    const lowerTrash = [datasetId, trashPrefix]
    const upperTrash = [datasetId, trashPrefix + '\uffff']
    const trashCount = await request(index.count(IDBKeyRange.bound(lowerTrash, upperTrash)))
    const count = trash ? trashCount : await request(index.count(IDBKeyRange.bound([datasetId], [datasetId, []]))) - trashCount
    // Resolve only the categories visible on this page, in the same read transaction.
    async function page(rows: Receipt[], next?: PageToken): Promise<ReceiptPage> {
      const entries = await Promise.all(rows.map(async row => {
        if (!row.categoryId) return row
        const category = await request<Category | undefined>(tx.objectStore('categories').get([datasetId, row.categoryId]))
        return { ...row, categoryName: category?.name }
      }))
      return { active, entries, count, trashCount, next }
    }
    if (trash) {
      const range = IDBKeyRange.bound(lowerTrash, token?.key ?? upperTrash, false, !!token?.key)
      const { entries, moreAfter } = await readPage(index, range, true, pageSize)
      return page(entries, moreAfter ? { datasetId, revision, group: 'trash', key: moreAfter } : undefined)
    }
    if (order === 'saved') {
      // No schema migration. Sort metadata once, then fetch only the next page by ID.
      const store = tx.objectStore('receipts')
      const offset = token?.offset ?? 0
      let savedIds = token?.savedIds
      let entries: Receipt[]
      if (!savedIds) {
        const rows: Receipt[] = await request(index.getAll(IDBKeyRange.bound([datasetId], lowerTrash, false, true)))
        rows.sort((a, b) => Number(b.receiptId === savedReceiptId) - Number(a.receiptId === savedReceiptId)
          || b.createdAt.localeCompare(a.createdAt) || b.receiptId.localeCompare(a.receiptId))
        savedIds = rows.map(row => row.receiptId)
        entries = rows.slice(0, pageSize)
      } else {
        entries = await Promise.all(savedIds.slice(offset, offset + pageSize).map(id => request<Receipt>(store.get([datasetId, id]))))
      }
      return page(entries, offset + pageSize < savedIds.length
        ? { datasetId, revision, group: 'saved', savedIds, offset: offset + pageSize } : undefined)
    }
    let dated: Receipt[] = []
    if (token?.group !== 'undated') {
      const backwards = order === 'newest'
      const lower = [datasetId, '0'], upper = [datasetId, ':']
      const range = backwards ? IDBKeyRange.bound(lower, token?.key ?? upper, false, Boolean(token?.key))
        : IDBKeyRange.bound(token?.key ?? lower, upper, Boolean(token?.key), false)
      const result = await readPage(index, range, backwards, pageSize)
      dated = result.entries
      if (result.moreAfter) return page(dated, { datasetId, revision, group: 'dated', key: result.moreAfter })
    }
    const key = token?.group === 'undated' ? token.key : undefined
    const range = IDBKeyRange.bound([datasetId, ''], key ?? [datasetId, '', []], false, Boolean(key))
    // A full dated page can continue with the undated group on the next read.
    if (dated.length === pageSize) {
      const exists = await request(index.getKey(range))
      return page(dated, exists ? { datasetId, revision, group: 'undated' } : undefined)
    }
    const rest = await readPage(index, range, true, pageSize - dated.length)
    return page([...dated, ...rest.entries], rest.moreAfter ? { datasetId, revision, group: 'undated', key: rest.moreAfter } : undefined)
  })
}
