import type { AssetDraft } from './storage'

export function encodeReceiptImage(image: HTMLCanvasElement, role: AssetDraft['role']): Promise<AssetDraft> {
  return new Promise((resolve, reject) => image.toBlob((blob) => {
    if (!blob) return reject(new Error('画像を保存できる形式に変換できません。'))
    resolve({ assetId: crypto.randomUUID(), role, width: image.width, height: image.height, blob })
  }, 'image/png'))
}

export function receiptThumbnail(image: HTMLCanvasElement) {
  const size = 144
  const scale = size / image.width
  const thumbnail = document.createElement('canvas')
  thumbnail.width = size
  thumbnail.height = Math.max(1, Math.min(size, Math.round(image.height * scale)))
  const context = thumbnail.getContext('2d')
  if (!context) throw new Error('サムネイルを作成できません。')
  // A long receipt shows its upper portion at the same scale as a short one.
  context.drawImage(image, 0, 0, image.width, Math.min(image.height, thumbnail.height / scale),
    0, 0, thumbnail.width, thumbnail.height)
  return encodeReceiptImage(thumbnail, 'thumbnail')
}
