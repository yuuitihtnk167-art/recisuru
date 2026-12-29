import { useState } from 'react'
import { makeSample } from '../receipts/sampleReceipt'
import { databaseName, saveReceipt } from '../receipts/storage'
import { snapshot } from './snapshot'

export default function PixelLab() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function seed() {
    if (databaseName !== 'recisuru-p13-dummy') return
    setBusy(true)
    try {
      const existing = new Set((await snapshot())?.receipts.map(r => r.receiptId))
      for (const [i, merchant] of ['架空スーパー 青空店', 'テスト商店（長尺）', '見本カフェ（日付なし）'].entries()) {
        const receiptId = 'dummy-' + i
        if (existing.has(receiptId)) continue
        await saveReceipt(await makeSample({ receiptId, imageVersionId: crypto.randomUUID() },
          i === 1 ? 'long' : 'short', { merchant, totalYen: [935, 2840, 520][i],
            purchaseDate: i === 2 ? null : '2026-12-2' + i, memo: '動作確認用 ダミー' }))
      }
      setMessage('3件の見本を用意しました。全件バックアップを開いてください。')
    } catch { setMessage('見本を準備できません。ブラウザの保存設定と容量を確認してください。') }
    finally { setBusy(false) }
  }
  return <main className="backup"><div>
    <strong>レシスル　実機テスト専用</strong><h1>全件バックアップを試す</h1>
    <p>公開版・開発版とは別のテスト領域です。実際のレシートは使わないでください。</p>
    <section><h2>短尺・長尺・日付なし</h2>
      <button disabled={busy} onClick={seed}>ダミーレシート3件を準備</button>
      <p role="status">{message}</p></section>
    <section><a href="?view=backup">全件バックアップ ›</a><br/><a href="?view=receipts">レシート一覧 ›</a></section>
  </div></main>
}
