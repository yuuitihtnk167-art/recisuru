import type { AssetDraft, ReceiptDraft, ReceiptFields } from './storage'

export type SampleLength = 'short' | 'long'
type SampleIds = { receiptId: string; imageVersionId: string }

function canvas(width: number, height: number) {
  const image = document.createElement('canvas')
  image.width = width
  image.height = height
  const context = image.getContext('2d')
  if (!context) throw new Error('サンプル画像を作成できません。')
  return { image, context }
}

function encode(image: HTMLCanvasElement, role: AssetDraft['role']): Promise<AssetDraft> {
  return new Promise((resolve, reject) => image.toBlob((blob) => {
    if (!blob) return reject(new Error('画像を保存できる形式に変換できません。'))
    resolve({ assetId: crypto.randomUUID(), role, width: image.width, height: image.height, blob })
  }, 'image/png'))
}

export async function makeSample(ids: SampleIds, length: SampleLength, fields: ReceiptFields): Promise<ReceiptDraft> {
  const long = length === 'long'
  const count = long ? 38 : 7
  const { image, context } = canvas(480, count * 35 + 138)
  context.fillStyle = 'white'
  context.fillRect(0, 0, image.width, image.height)
  context.fillStyle = '#17212b'
  context.font = 'bold 25px sans-serif'
  context.fillText('サンプルレシート', 32, 46)
  context.font = '21px monospace'
  for (let i = 0; i < count; i++) {
    const item = ['紅茶', 'コーヒー', 'パン', 'ノート'][i % 4]
    context.fillText(`${String(i + 1).padStart(2, '0')}  ${item}`, 32, 87 + i * 35)
    context.fillText(`${120 + (i * 13 % 90)} 円`, 348, 87 + i * 35)
  }
  context.fillText('明細ここまで', 32, image.height - 22)
  const portions = long ? [[0, 840], [640, image.height - 640]] : [[0, image.height]]
  const sources = portions.map(([top, height]) => {
    const source = canvas(500, height + 20)
    source.context.fillStyle = '#cbd5e1'
    source.context.fillRect(0, 0, 500, height + 20)
    source.context.drawImage(image, 0, top, image.width, height, 10, 10, image.width, height)
    return encode(source.image, long ? 'segment' : 'original')
  })
  const thumbnail = canvas(144, Math.min(144, Math.round(image.height * 0.3)))
  thumbnail.context.drawImage(image, 0, 0, 480, thumbnail.image.height / 0.3, 0, 0, 144, thumbnail.image.height)
  const [encodedSources, display, thumb] = await Promise.all([
    Promise.all(sources), encode(image, long ? 'composite' : 'corrected'), encode(thumbnail.image, 'thumbnail'),
  ])
  return { ...ids, fields, sources: encodedSources, display, thumbnail: thumb }
}
