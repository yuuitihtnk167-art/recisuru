import { BlobReader, ZipReader, ZipWriter, TextWriter } from '@zip.js/zip.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { extensions, type Part, type Snapshot } from './snapshot'

export type ListedFile = { path: string; size: number; sha256: string; assetId?: string }
export type Proof = { name: string; size: number; hash: string; manifestHash: string; count: number; images: number }
export type Job = { signal: AbortSignal; progress: (done: number, total: number) => void }
export type SetInfo = { updated?: boolean; generation?: number; setId: string; createdAt: string; source: string; totalParts: number; totalCount: number }
const options = { useWebWorkers: false, useCompressionStream: false }

export async function digest(blob: Blob, signal: AbortSignal, progress?: Job['progress'], chunk = 1024 * 1024) {
  if (!Number.isSafeInteger(chunk) || chunk <= 0) throw new RangeError('Invalid chunk size')
  const state = sha256.create()
  for (let i = 0; i < blob.size; i += chunk) {
    signal.throwIfAborted()
    const bytes = await blob.slice(i, i + chunk).arrayBuffer()
    signal.throwIfAborted()
    state.update(new Uint8Array(bytes))
    progress?.(Math.min(blob.size, i + chunk), blob.size)
  }
  signal.throwIfAborted()
  return bytesToHex(state.digest())
}

function json(value: unknown) {
  return new Blob([JSON.stringify(value)], { type: 'application/json' })
}

export function japanTime(iso: string) {
  const jst = new Date(Date.parse(iso) + 9 * 3600000).toISOString()
  return jst.slice(0, 10).replaceAll('-', '/') + ' ' + jst.slice(11, 16)
}

export function generation(info: SetInfo) {
  // Older updates stored a flag only. Count the first identifiable update as 01.
  return info.generation ?? (info.updated ? 1 : 0)
}

export function filename(info: SetInfo, number: number, collision = false) {
  const stamp = japanTime(info.createdAt).replace(/[/ :]/g, x => x === ' ' ? '_' : '')
  const width = Math.max(2, String(info.totalParts).length)
  const pad = (n: number) => String(n).padStart(width, '0')
  const part = info.totalParts > 1 ? pad(number) + '-' + pad(info.totalParts) + '_' : ''
  const n = generation(info)
  const label = n ? '更新' + String(n).padStart(2, '0') : '初版'
  return stamp + '_' + part + label + '_ReciSuru' + (collision ? '_' + info.setId : '') + '.zip'
}

// Browsers choose the download destination. Reserve the short name across tabs;
// if storage is unavailable use the unique set ID instead.
export async function downloadName(info: SetInfo, part: number) {
  const name = filename(info, part)
  try {
    return await navigator.locks.request('recisuru.names', () => {
      const key = 'recisuru.downloads'
      const recent: string[] = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (recent.includes(name)) return filename(info, part, true)
      localStorage.setItem(key, JSON.stringify([...recent.slice(-1999), name]))
      return name
    })
  } catch { return filename(info, part, true) }
}

// For direct saves the caller owns close/abort so it can check the revision before committing.
export async function createArchive(data: Snapshot, part: Part, info: SetInfo, number: number,
  { signal, progress }: Job, target?: FileSystemWritableFileStream, expected?: Map<string, string>) {
  const files: ListedFile[] = []
  const chunks: Blob[] = []
  const state = sha256.create()
  let size = 0
  const output = new WritableStream<Uint8Array<ArrayBuffer>>({
    async write(chunk) {
      signal.throwIfAborted()
      state.update(chunk)
      size += chunk.byteLength
      if (target) await target.write(chunk)
      else chunks.push(new Blob([chunk]))
    },
  })
  const zip = new ZipWriter(output, { ...options, level: 0, dataDescriptor: true, dataDescriptorSignature: true })
  async function add(path: string, blob: Blob, assetId?: string) {
    const sha256 = await digest(blob, signal)
    if (assetId && expected && sha256 !== expected.get(assetId)) throw new Error('画像が一致しません。元のZIPを選び直してください。')
    files.push({ path, size: blob.size, sha256, assetId })
    await zip.add(path, new BlobReader(blob), { signal })
  }
  const metadata = {
    active: data.active, categories: data.categories,
    receipts: part.receipts.map(({ thumbnailAssetId, categoryKey, dateKey, trashRevision, trashedAt, ...receipt }) => {
      if (trashedAt) throw new Error('ゴミ箱のレシートは書き出せません。')
      return receipt
    }),
    imageVersions: part.versions.map(({ thumbnailAssetId, ...version }) => version),
    imageAssets: part.assets.map(({ blob, ...asset }) => asset),
  }
  const dataFile = json(metadata)
  if (expected && dataFile.size > 16 * 1048576) throw new Error('更新版の管理情報が大きすぎます。')
  await add('data.json', dataFile)
  let done = 0
  for (const a of part.assets) {
    await add('images/' + a.assetId + '.' + extensions.get(a.mimeType), a.blob, a.assetId)
    progress(++done, part.assets.length)
  }
  const manifest = json({ format: 'recisuru-backup', formatVersion: 1, ...info, part: number,
    receiptCount: part.receipts.length, receiptIds: part.receipts.map(r => r.receiptId), files })
  if (expected && manifest.size > 16 * 1048576) throw new Error('更新版のファイル一覧が大きすぎます。')
  const manifestHash = await digest(manifest, signal)
  await zip.add('manifest.json', new BlobReader(manifest), { signal })
  await zip.close()
  signal.throwIfAborted()
  if (expected && size > 240 * 1048576) throw new Error('更新版が1冊の容量上限を超えました。')
  const proof: Proof = { name: filename(info, number), size, hash: bytesToHex(state.digest()), manifestHash,
    count: part.receipts.length, images: part.assets.length }
  return { proof, blob: target ? undefined : new Blob(chunks, { type: 'application/zip' }) }
}

// Only inspect a file matching the exact bytes written for this job. This is not a general importer.
export async function verifyArchive(file: Blob, proof: Proof, { signal, progress }: Job, onEntries?: () => void) {
  const mismatch = () => new Error('書き出したZIPと一致しません。破損またはファイルの選び違いを確認してください。')
  if (file.size !== proof.size || await digest(file, signal, (n, total) => progress(n, total * 2)) !== proof.hash) throw mismatch()
  onEntries?.()
  const reader = new ZipReader(new BlobReader(file), { ...options, checkSignature: true })
  try {
    const entries = await reader.getEntries()
    const last = entries.pop()
    if (!last || last.directory || last.filename !== 'manifest.json' || last.compressionMethod !== 0 || last.encrypted) throw mismatch()
    const text = await last.getData(new TextWriter(), { signal })
    if (await digest(new Blob([text]), signal) !== proof.manifestHash) throw mismatch()
    const manifest = JSON.parse(text)
    const files: ListedFile[] = manifest.files
    if (manifest.format !== 'recisuru-backup' || manifest.formatVersion !== 1 ||
      manifest.receiptCount !== proof.count || entries.length !== proof.images + 1 || files.length !== entries.length) throw mismatch()
    for (const [i, entry] of entries.entries()) {
      signal.throwIfAborted()
      const expected = files[i]
      if (entry.directory || entry.encrypted || entry.compressionMethod !== 0 ||
        entry.filename !== expected.path || entry.uncompressedSize !== expected.size) throw mismatch()
      const state = sha256.create()
      if (i === 0) {
        const raw = await entry.getData(new TextWriter(), { signal })
        state.update(new TextEncoder().encode(raw))
        const data = JSON.parse(raw)
        if (entry.filename !== 'data.json' || data.receipts.length !== proof.count ||
          data.receipts.some((r: { receiptId: string }, j: number) => r.receiptId !== manifest.receiptIds[j]) ||
          data.imageAssets.length !== proof.images ||
          data.imageAssets.some((a: { assetId: string }, j: number) => a.assetId !== files[j + 1].assetId)) throw mismatch()
      } else {
        await entry.getData(new WritableStream({ write(chunk) { signal.throwIfAborted(); state.update(chunk) } }), { signal })
      }
      if (bytesToHex(state.digest()) !== expected.sha256) throw mismatch()
      progress(entries.length + i + 1, 2 * entries.length)
    }
    signal.throwIfAborted()
  } finally { await reader.close() }
}
