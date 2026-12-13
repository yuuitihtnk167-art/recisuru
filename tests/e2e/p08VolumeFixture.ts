// Loaded only by the benchmark on its own origin. Never import from the app.
export async function seedP08Volume(target: number) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open('recisuru', 1)
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
  })
  function request<T>(value: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      value.onsuccess = () => resolve(value.result)
      value.onerror = () => reject(value.error)
    })
  }
  const title = '実機検証レシート '
  try {
    const read = db.transaction(['receipts', 'meta'])
    const [active, previous] = await Promise.all([
      request(read.objectStore('meta').get('activeDataset')),
      request(read.objectStore('receipts').getAll()),
    ])
    if (!active || previous.some((row) => row.datasetId !== active.datasetId || !row.merchant?.startsWith(title))) {
      throw new Error('端末の実データが混在するため、検証用の登録を行いません。')
    }
    if (previous.length > target) throw new Error('検証データを縮小する操作はありません。')
    const makeAsset = async (width: number, height: number, variant: number, kind: string) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fcfaf3'
      ctx.fillRect(0, 0, width, height)
      if (kind === 'source') {
        ctx.fillStyle = '#475569'
        ctx.fillRect(0, 0, 13, height)
        ctx.fillRect(width - 13, 0, 13, height)
      }
      const ink = Math.round(width / 22)
      ctx.font = `${ink}px sans-serif`
      ctx.fillStyle = '#17212b'
      ctx.fillText('検証用レシート', width * 0.08, ink * 2.2)
      for (let y = ink * 3.7, row = 1; y < height - ink; row++, y += ink * 1.7) {
        ctx.fillText(`${row}. ${['コーヒー', '紙袋', '文具', '食品'][row % 4]}`, width * 0.08, y)
        ctx.fillText(`${(row * 113 + variant * 27) % 7000} 円`, width * 0.66, y)
      }
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => {
        if (value) resolve(value)
        else reject(new Error('検証画像を生成できません。'))
      }, 'image/jpeg', 0.83))
      return { blob, width, height, mimeType: blob.type, byteLength: blob.size }
    }
    const variants = await Promise.all(Array.from({ length: 16 }, async (_, index) => {
      const [original, short, composite, thumb] = await Promise.all([
        makeAsset(720, 1420, index, 'source'), makeAsset(690, 780, index, 'short'),
        makeAsset(690, 2700, index, 'long'), makeAsset(144, 144, index, 'thumbnail'),
      ])
      return { original, short, composite, thumb }
    }))
    const { datasetId } = active
    let logicalBytesAdded = 0
    for (let first = previous.length + 1; first <= target; first += 40) {
      const last = Math.min(first + 39, target)
      const tx = db.transaction(['receipts', 'imageAssets', 'imageVersions', 'meta'], 'readwrite')
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
      const assets = tx.objectStore('imageAssets')
      for (let index = first; index <= last; index++) {
        const { original, short, composite, thumb } = variants[index % variants.length]
        const long = index % 5 === 0
        const receiptId = `p08-volume-${String(index).padStart(4, '0')}`
        const purchaseDate = index % 7 ? new Date(Date.UTC(2023, 0, index)).toISOString().slice(0, 10) : null
        const createdAt = new Date(Date.UTC(2025, 0, 1, 0, index)).toISOString()
        const imageVersionId = `${receiptId}-v1`
        const writeImage = (suffix: string, role: string, data: typeof short) => {
          const assetId = `${receiptId}-${suffix}`
          assets.add({ ...data, datasetId, receiptId, assetId, role, createdAt })
          logicalBytesAdded += data.byteLength
          return assetId
        }
        const sourceAssetIds = [writeImage('source-1', long ? 'segment' : 'original', original)]
        if (long) sourceAssetIds.push(writeImage('source-2', 'segment', variants[(index + 1) % variants.length].original))
        const displayAssetIds = [writeImage('display', long ? 'composite' : 'corrected', long ? composite : short)]
        const thumbnailAssetId = writeImage('thumbnail', 'thumbnail', thumb)
        tx.objectStore('imageVersions').add({ datasetId, receiptId, imageVersionId, createdAt,
          sourceAssetIds, displayAssetIds, recipeVersion: 1, recipe: { kind: 'sample' } })
        tx.objectStore('receipts').add({ datasetId, receiptId, currentImageVersionId: imageVersionId,
          previousImageVersionId: null, originalAssetIds: sourceAssetIds, thumbnailAssetId, purchaseDate,
          dateKey: purchaseDate ?? '', categoryId: null, categoryKey: '', merchant: `${title}${index}`,
          totalYen: index % 11 === 0 ? 0 : index % 13 === 0 ? null : index * 19, memo: null,
          revision: 1, createdAt, updatedAt: createdAt })
      }
      tx.objectStore('meta').put({ ...active, revision: active.revision + last - previous.length })
      await done
    }
    return { count: target, added: target - previous.length, logicalBytesAdded, variants: variants.length }
  } finally {
    db.close()
  }
}
