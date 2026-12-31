import { BlobReader, ZipReader, Uint8ArrayWriter, type FileEntry } from '@zip.js/zip.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { digest, type Job, type ListedFile, type SetInfo } from './archive'
import { extensions, partition, type Snapshot } from './snapshot'
import type { Asset, ImageRecipe, Receipt } from '../receipts/storage'

type Manifest = SetInfo & {
  format: string; formatVersion: number; part: number; receiptCount: number; receiptIds: string[]; files: ListedFile[]
}
type Metadata = Pick<Snapshot, 'active' | 'categories'> & {
  receipts: Omit<Receipt, 'thumbnailAssetId' | 'dateKey' | 'categoryKey'>[]
  imageVersions: Snapshot['versions']
  imageAssets: Omit<Asset, 'blob'>[]
}
export type CheckedPart = { file: File; manifest: Manifest; data: Snapshot; hash: string }
export class InspectionError extends Error {}
const MiB = 1024 * 1024
// Web Crypto requires a complete buffer. Never buffer an entire large image or ZIP.
const nativeLimit = 8 * MiB
export type InspectionProgress = {
  stage: '管理情報を確認中' | '画像を確認中' | '編集履歴と画像の対応を確認中' | 'ZIP全体を照合中' | '分冊の組み合わせを確認中'
  done?: number
  total?: number
}

function canBuffer(size: number) {
  return size <= nativeLimit && typeof globalThis.crypto?.subtle?.digest === 'function'
}

async function nativeHash(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
  signal.throwIfAborted()
  let result: ArrayBuffer
  try {
    result = await crypto.subtle.digest('SHA-256', bytes)
  } catch {
    signal.throwIfAborted()
    return undefined
  }
  signal.throwIfAborted()
  return bytesToHex(new Uint8Array(result))
}

export async function inspectZipHash(file: Blob, { signal, progress }: Job) {
  signal.throwIfAborted()
  progress(0, file.size)
  if (canBuffer(file.size)) {
    const hash = await nativeHash(new Uint8Array(await file.arrayBuffer()), signal)
    if (hash !== undefined) {
      progress(file.size, file.size)
      signal.throwIfAborted()
      return hash
    }
  }
  // One incremental SHA-256 state over the entire byte sequence, including ZIP headers.
  return digest(file, signal, progress, MiB / 4)
}
function requireValid(ok: unknown, message = '管理情報に不整合があります。'): asserts ok {
  if (!ok) throw new InspectionError(message)
}
const positive = (n: number) => Number.isSafeInteger(n) && n > 0
const id = (s: string) => typeof s === 'string' && /^[a-z0-9_-]{1,160}$/i.test(s)
const ids = (a: string[]) => Array.isArray(a) && a.length > 0 && a.every(id) && new Set(a).size === a.length
const timestamp = (s: string) => typeof s === 'string' && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === (s.length === 20 ? s.replace(/Z$/, '.000Z') : s)
const optionalText = (s: string | null) => s === null || typeof s === 'string'

function validRecipe(r: ImageRecipe) {
  if (r?.kind === 'sample') return true
  if (r?.kind !== 'capture' || !Array.isArray(r.seams)) return false
  if (r.guideWidth !== undefined && !Number.isFinite(r.guideWidth)) return false
  if (r.imported !== undefined && typeof r.imported !== 'boolean') return false
  const f = r.finish
  return (f === null || (f?.rect && [f.rect.left, f.rect.top, f.rect.right, f.rect.bottom,
    f.x, f.y, f.scale, f.angle].every(Number.isFinite) && f.scale > 0)) &&
    r.seams.every(s => [s.fraction, s.x, s.scale, s.rotation].every(Number.isFinite) && s.scale > 0 &&
      [s.cut, s.pivot].every(n => n === undefined || Number.isFinite(n)))
}

function validateMetadata(m: Manifest, d: Metadata) {
  requireValid(d.active?.key === 'activeDataset' && id(d.active.datasetId) &&
    Number.isSafeInteger(d.active.revision) && d.active.revision >= 0)
  requireValid(Array.isArray(d.categories) && new Set(d.categories.map(c => c.categoryId)).size === d.categories.length &&
    d.categories.every(c => id(c.categoryId) && typeof c.name === 'string' && c.name.trim()))
  requireValid(Array.isArray(d.receipts) && d.receipts.length === m.receiptCount &&
    Array.isArray(d.imageVersions) && Array.isArray(d.imageAssets) && d.imageAssets.length === m.files.length - 1)
  for (const row of [...d.receipts, ...d.imageVersions, ...d.imageAssets]) {
    requireValid(row.datasetId === d.active.datasetId && id(row.receiptId) && timestamp(row.createdAt))
  }
  d.receipts.forEach((r, i) => {
    requireValid(!('trashedAt' in r) && !('trashRevision' in r) &&
      (r.restoreKeys === undefined || (Array.isArray(r.restoreKeys) && r.restoreKeys.every(k => typeof k === 'string' && /^[a-f0-9]{64}$/.test(k)))))
    requireValid(r.receiptId === m.receiptIds[i] && ids(r.originalAssetIds) && id(r.currentImageVersionId) &&
      (r.previousImageVersionId === null || id(r.previousImageVersionId)) && timestamp(r.updatedAt) && positive(r.revision) &&
      optionalText(r.merchant) && optionalText(r.memo) && (r.totalYen === null || Number.isSafeInteger(r.totalYen)) &&
      (r.purchaseDate === null || (typeof r.purchaseDate === 'string' && /^\d{4}-\d\d-\d\d$/.test(r.purchaseDate) &&
        !r.purchaseDate.startsWith('0000') && Number.isFinite(Date.parse(r.purchaseDate)) &&
        new Date(r.purchaseDate).toISOString().startsWith(r.purchaseDate))))
  })
  const assets = new Map(d.imageAssets.map(a => [a.assetId, a]))
  const originals = new Map(d.receipts.map(r => [r.receiptId, r.originalAssetIds]))
  for (const v of d.imageVersions) {
    requireValid(id(v.imageVersionId) && ids(v.sourceAssetIds) && ids(v.displayAssetIds) &&
      JSON.stringify(originals.get(v.receiptId)) === JSON.stringify(v.sourceAssetIds) &&
      v.recipeVersion === 1 && validRecipe(v.recipe), '編集履歴を確認できません。')
    if (v.displayDimensions !== undefined) requireValid(Array.isArray(v.displayDimensions) &&
      v.displayDimensions.length === v.displayAssetIds.length && v.displayDimensions.every((size, i) => {
        const a = assets.get(v.displayAssetIds[i])
        return a && size.width === a.width && size.height === a.height
      }))
  }
  d.imageAssets.forEach((a, i) => {
    const listed = m.files[i + 1]
    requireValid(id(a.assetId) && a.role !== 'thumbnail' && extensions.has(a.mimeType) &&
      listed.assetId === a.assetId && listed.path === 'images/' + a.assetId + '.' + extensions.get(a.mimeType) &&
      listed.size === a.byteLength && positive(a.width) && positive(a.height) && a.width * a.height <= 64_000_000,
    '画像の形式・寸法・管理情報を確認できません。')
  })
}

async function readJson(entry: FileEntry, signal: AbortSignal, expected?: string) {
  requireValid(entry.uncompressedSize <= 16 * MiB, '管理情報が大きすぎます。')
  const bytes = await entry.getData(new Uint8ArrayWriter(), { signal })
  if (expected) requireValid(bytesToHex(sha256(bytes)) === expected, '管理情報の照合に失敗しました。')
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

async function imageHash(entry: FileEntry, signal: AbortSignal) {
  // Both paths read through zip.js so that CRC and local header checks always run.
  if (canBuffer(entry.uncompressedSize)) {
    const bytes = await entry.getData(new Uint8ArrayWriter(), { signal })
    requireValid(bytes.byteLength === entry.uncompressedSize)
    const hash = await nativeHash(bytes, signal)
    if (hash !== undefined) return hash
    // Reuse the verified bytes on platforms that expose but reject Web Crypto.
    return digest(new Blob([bytes]), signal, undefined, MiB / 4)
  }
  const state = sha256.create()
  await entry.getData(new WritableStream({ write(chunk) {
    signal.throwIfAborted()
    state.update(chunk)
  } }), { signal })
  signal.throwIfAborted()
  return bytesToHex(state.digest())
}

// STORE entries can reference the original file directly after CRC and SHA-256 validation.
async function image(file: File, entry: FileEntry, a: Omit<Asset, 'blob'>, hash: string, signal: AbortSignal) {
  const actual = await imageHash(entry, signal)
  const start = entry.localDirectory?.dataOffset
  requireValid(start !== undefined && actual === hash, '画像の照合に失敗しました。')
  const blob = file.slice(start, start + a.byteLength, a.mimeType)
  const magic = String.fromCharCode(...new Uint8Array(await blob.slice(0, 12).arrayBuffer()))
  const type = magic.startsWith('\xff\xd8\xff') ? 'image/jpeg' : magic.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : magic.startsWith('RIFF') && magic.slice(8) === 'WEBP' ? 'image/webp' : null
  requireValid(type === a.mimeType, '画像の形式が一致しません。')
  if (type === 'image/png') {
    const header = new DataView(await blob.slice(16, 24).arrayBuffer())
    requireValid(header.getUint32(0) === a.width && header.getUint32(4) === a.height, '画像の寸法が一致しません。')
  }
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    requireValid(bitmap.width === a.width && bitmap.height === a.height, '画像の寸法が一致しません。')
  } finally { bitmap.close() }
  return { ...a, blob }
}

export async function inspectPart(file: File, signal: AbortSignal, report: (p: InspectionProgress) => void): Promise<CheckedPart> {
  signal.throwIfAborted()
  report({ stage: '管理情報を確認中' })
  requireValid(file.size > 0 && file.size <= 240 * MiB, '空のZIP、または1冊の容量上限を超えています。')
  const reader = new ZipReader(new BlobReader(file), {
    useWebWorkers: false, strictness: 'strict', checkSignature: true, checkOverlappingEntry: true,
  })
  try {
    const entries: FileEntry[] = []
    const names = new Set<string>()
    let size = 0
    for await (const e of reader.getEntriesGenerator()) {
      signal.throwIfAborted()
      requireValid(!e.directory && !e.encrypted && e.compressionMethod === 0 && e.uncompressedSize === e.compressedSize &&
        positive(e.uncompressedSize) && !names.has(e.filename) && entries.length < 10002 &&
        (size += e.uncompressedSize) <= file.size, '無圧縮のレシスルZIPを選んでください。重複や不正な項目にも対応していません。')
      names.add(e.filename)
      entries.push(e)
    }
    const last = entries.pop()
    requireValid(last?.filename === 'manifest.json' && entries[0]?.filename === 'data.json', 'レシスルのファイル一覧または管理情報がありません。')
    const m: Manifest = await readJson(last, signal)
    requireValid(m.format === 'recisuru-backup' && m.formatVersion === 1, 'このバックアップ形式には対応していません。')
    requireValid((m.updated === undefined || typeof m.updated === 'boolean') &&
      (m.generation === undefined || (Number.isSafeInteger(m.generation) && m.generation >= 0 &&
        (m.generation > 0) === !!m.updated)))
    requireValid(['public', 'dev', 'test'].includes(m.source) && timestamp(m.createdAt) && id(m.setId) &&
      positive(m.part) && positive(m.totalParts) && m.part <= m.totalParts && m.totalParts <= 1000 &&
      positive(m.totalCount) && positive(m.receiptCount) && m.receiptCount <= m.totalCount &&
      ids(m.receiptIds) && m.receiptIds.length === m.receiptCount && Array.isArray(m.files))
    requireValid(m.files.length === entries.length && m.files.every((f, i) => f.path === entries[i].filename &&
      f.size === entries[i].uncompressedSize && typeof f.sha256 === 'string' && /^[a-f0-9]{64}$/.test(f.sha256)),
    '画像の不足、またはファイル一覧の不一致があります。')
    const d: Metadata = await readJson(entries[0], signal, m.files[0].sha256)
    validateMetadata(m, d)
    requireValid(d.imageAssets.reduce((n, a) => n + a.byteLength, 0) <= 192 * MiB, '分冊の画像容量が上限を超えています。')
    const data: Snapshot = { active: d.active, categories: d.categories, versions: d.imageVersions, assets: [],
      receipts: d.receipts.map(r => ({ ...r, dateKey: r.purchaseDate ?? '', categoryKey: r.categoryId ?? '', thumbnailAssetId: null })) }
    const total = d.imageAssets.length
    report({ stage: '画像を確認中', done: 0, total })
    for (const [i, a] of d.imageAssets.entries()) {
      signal.throwIfAborted()
      data.assets.push(await image(file, entries[i + 1], a, m.files[i + 1].sha256, signal))
      signal.throwIfAborted()
      report({ stage: '画像を確認中', done: i + 1, total })
    }
    report({ stage: '編集履歴と画像の対応を確認中' })
    try { requireValid(partition(data).length === 1) }
    catch { throw new InspectionError('レシートと画像・編集履歴・カテゴリーの対応が不正です。') }
    const hash = await inspectZipHash(file, { signal, progress: (done, total) => report({ stage: 'ZIP全体を照合中', done, total }) })
    return { file, manifest: m, data, hash }
  } finally { await reader.close() }
}

export function groupParts(parts: CheckedPart[]) {
  const groups = new Map<string, CheckedPart[]>()
  for (const p of parts) {
    const key = p.manifest.setId
    const list = groups.get(key) ?? []
    const same = list.find(o => o.manifest.part === p.manifest.part)
    if (same) requireValid(same.hash === p.hash, p.manifest.part + '冊目に内容の異なるZIPがあります。')
    else list.push(p)
    groups.set(key, list)
  }
  return Array.from(groups.values(), list => {
    list.sort((a, b) => a.manifest.part - b.manifest.part)
    const { manifest: m, data } = list[0]
    const seen = new Set<string>()
    let count = 0, images = 0, bytes = 0
    for (const p of list) {
      const n = p.manifest
      requireValid(n.generation === m.generation && n.updated === m.updated && n.source === m.source && n.createdAt === m.createdAt && n.totalParts === m.totalParts &&
        n.totalCount === m.totalCount && p.data.active.datasetId === data.active.datasetId &&
        p.data.active.revision === data.active.revision && JSON.stringify(p.data.categories) === JSON.stringify(data.categories),
      '分冊の作成情報やカテゴリーが一致しません。')
      for (const key of [...n.receiptIds.map(i => 'r'+i), ...p.data.assets.map(a => 'a'+a.assetId),
        ...p.data.versions.map(v => 'v'+v.imageVersionId)]) {
        requireValid(!seen.has(key), '分冊の間でレシート・画像・編集履歴の番号が重複しています。')
        seen.add(key)
      }
      count += n.receiptCount
      images += p.data.assets.length
      bytes += p.file.size
    }
    const missing = Array.from({ length: m.totalParts }, (_, i) => i + 1).filter(i => !list.some(p => p.manifest.part === i))
    requireValid(missing.length ? count + missing.length <= m.totalCount : count === m.totalCount, '分冊の合計件数が一致しません。')
    return { list, m, missing, count, images, bytes }
  })
}
