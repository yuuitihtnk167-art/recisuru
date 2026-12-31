import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { request, transact, type ActiveDataset } from '../receipts/storage'

export type Origin = {
  sourceId: string
  localId: string
  restoreKey: string
  revision: number
  image: string
}

export function fingerprint(hashes: string[]) {
  // In part-number order. Each hash covers the entire ZIP including the set ID.
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(hashes))))
}

const keyOf = (hash: string) => 'updateOrigin:' + hash

export async function bindOrigins(meta: IDBObjectStore, hash: string, links: Origin[]) {
  const key = keyOf(hash)
  const previous: Origin[] = (await request(meta.get(key)))?.links ?? []
  const combined = new Map(previous.map(link => [link.sourceId, link]))
  for (const link of links) combined.set(link.sourceId, link)
  await request(meta.put({ key, links: [...combined.values()] }))
}

export function readOrigins(hash: string): Promise<Origin[]> {
  return transact([], 'readonly', async tx =>
    (await request(tx.objectStore('meta').get(keyOf(hash))))?.links ?? [])
}

export function recordUpdate(base: ActiveDataset, hashes: string[], links: Origin[], signal: AbortSignal) {
  return transact([], 'readwrite', async (tx, current) => {
    if (current.datasetId !== base.datasetId || current.revision !== base.revision) {
      throw new Error('保存データが変わりました。')
    }
    signal.throwIfAborted()
    await bindOrigins(tx.objectStore('meta'), fingerprint(hashes), links)
    signal.throwIfAborted()
  })
}
