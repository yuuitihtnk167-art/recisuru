import { describe, expect, it } from 'vitest'
import { createArchive, verifyArchive } from '../../src/backup/archive'
import { partition, type Snapshot } from '../../src/backup/snapshot'

const active = { key: 'activeDataset' as const, datasetId: 'lab', revision: 2 }
const info = { createdAt: '2026-12-29T00:00:00Z', source: 'test', setId: 'sample', totalCount: 2, totalParts: 2 }
function fixture(): Snapshot {
  const s: Snapshot = { active, receipts: [], versions: [], assets: [], categories: [] }
  for (const receiptId of ['a', 'b']) {
    const common = { receiptId, datasetId: 'lab', createdAt: info.createdAt }
    const sourceAssetIds = [receiptId + '1']
    const displayAssetIds = [receiptId + '2']
    s.receipts.push({ ...common, originalAssetIds: sourceAssetIds, currentImageVersionId: receiptId,
      previousImageVersionId: null, thumbnailAssetId: null, updatedAt: info.createdAt, categoryId: null,
      categoryKey: '', dateKey: '', purchaseDate: null, merchant: '試験', totalYen: null, memo: null, revision: 1 })
    s.versions.push({ ...common, imageVersionId: receiptId, recipeVersion: 1, recipe: { kind: 'sample' },
      sourceAssetIds, displayAssetIds })
    for (const assetId of [...sourceAssetIds, ...displayAssetIds]) {
      const blob = new Blob([assetId], { type: 'image/png' })
      s.assets.push({ ...common, assetId, role: assetId.endsWith('1') ? 'original' : 'corrected',
        width: 1, height: 1, blob, mimeType: blob.type, byteLength: blob.size })
    }
  }
  return s
}

describe('P13-2', () => {
  it('keeps each receipt together and rejects missing or foreign assets', () => {
    const data = fixture()
    expect(partition(data, 4).map(p => p.assets.map(a => a.assetId))).toEqual([['a1','a2'],['b1','b2']])
    expect(() => partition(data, 3)).toThrow(/上限/)
    data.assets[0].receiptId = 'b'
    expect(() => partition(data)).toThrow(/対応/)
    data.assets.shift()
    expect(() => partition(data)).toThrow(/対応/)
  })
  it('checks each part against its own proof and stops on cancellation', async () => {
    const data = fixture()
    const parts = partition(data, 4)
    const ctrl = new AbortController()
    const job = { signal: ctrl.signal, progress: () => {} }
    const first = await createArchive(data, parts[0], info, 1, job)
    const second = await createArchive(data, parts[1], info, 2, job)
    await verifyArchive(first.blob!, first.proof, job)
    await expect(verifyArchive(second.blob!, first.proof, job)).rejects.toThrow(/一致/)
    await expect(createArchive(data, parts[0], info, 1, { ...job, progress: () => ctrl.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(verifyArchive(second.blob!, second.proof, job)).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('propagates a full destination without completing the archive', async () => {
    const data = fixture()
    const target = { write: async () => { throw new DOMException('full', 'QuotaExceededError') } } as unknown as FileSystemWritableFileStream
    await expect(createArchive(data, partition(data)[0], info, 1,
      { signal: new AbortController().signal, progress: () => {} }, target)).rejects.toMatchObject({ name: 'QuotaExceededError' })
  })
})
