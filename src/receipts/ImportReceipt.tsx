import { savedNewReceipt, useProtection } from '../app/navigation'
import { useRef, useState } from 'react'
import { correctSingleImage } from '../prototype/p07/ShortReceipt'
import { ImageAdjustment } from './EditReceipt'
import { decodeImage, displaySource } from './editSource'
import { saveReceipt } from './storage'
import type { AssetDraft } from './storage'

async function prepareFile(file: File) {
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const magic = String.fromCharCode(...header)
  const type = magic.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : magic.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : magic.startsWith('RIFF') && magic.slice(8) === 'WEBP' ? 'image/webp' : null
  if (!type) throw new Error('形式を確認してください。')
  const blob = file.slice(0, file.size, type)
  const { image, width, height } = await decodeImage(blob)
  const original: AssetDraft = { assetId: crypto.randomUUID(), blob, width, height, role: 'original' }
  const corrected = correctSingleImage({ image })
  return { receiptId: crypto.randomUUID(), original, image, source: displaySource([corrected.canvas]), rect: corrected.outline ? corrected.rect : undefined }
}

export function ImportReceipt() {
  const picker = useRef<HTMLInputElement>(null)
  const [data, setData] = useState<Awaited<ReturnType<typeof prepareFile>>>()
  const [busy, setBusy] = useState(false)
  useProtection(false, busy)
  const [error, setError] = useState('')
  async function select(file?: File) {
    if (!file || busy) return
    setBusy(true)
    setError('')
    try { setData(await prepareFile(file)) }
    catch { setError('画像を開けません。JPEG・PNG・WebPの画像を選び直してください。') }
    finally { setBusy(false) }
  }

  const choose = () => picker.current?.click()
  return <>
    <input ref={picker} hidden type="file" aria-label="レシート画像" accept="image/jpeg,image/png,image/webp"
      disabled={busy} onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        void select(file)
      }} />
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">画像を読み込んでいます</p>}
    {data ? <div inert={busy}>
      <ImageAdjustment key={data.original.assetId} source={data.source} rect={data.rect} title="取り込む画像を確認"
        cancel="?view=receipts" choose={choose} onSaved={savedNewReceipt} original={async () => displaySource([data.image])}
        save={async ({ display, thumbnail, finish, imageVersionId }) => {
          const receipt = await saveReceipt({
            receiptId: data.receiptId, imageVersionId,
            fields: { purchaseDate: null, merchant: null, memo: null, totalYen: null },
            sources: [data.original], display, thumbnail, recipe: { kind: 'capture', imported: true, finish, seams: [] },
          })
          return receipt.receiptId
        }} />
    </div> : <main className="p07">
      <h1>画像を取り込む</h1>
      <p>JPEG・PNG・WebPの画像を1枚選んでください。元の画像も端末内に保存します。</p>
      <div className="p07-actions">
        <a href="?view=receipts">一覧に戻る</a>
        <button type="button" disabled={busy} className="p07-primary" onClick={choose}>画像を選ぶ</button>
      </div>
    </main>}
  </>
}
