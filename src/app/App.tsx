import { Prototype } from '../prototype/p07/Prototype'
import { Sample } from '../prototype/p07/Sample'
import { CaptureReceipt } from '../receipts/CaptureReceipt'
import { ReceiptLibrary } from '../receipts/ReceiptLibrary'
import { EditReceipt } from '../receipts/EditReceipt'
import { ImportReceipt } from '../receipts/ImportReceipt'
import { officialName } from './identity'
import { lazy, Suspense } from 'react'
import '../backup/backup.css'

const Backup = lazy(() => import('../backup/Backup'))
const Preview = lazy(() => import('../backup/Preview'))
const PixelLab = import.meta.env.MODE === 'pixel' ? lazy(() => import('../backup/PixelLab')) : null

export function App() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
  const prototype = params.get('p07')
  if (params.get('view') === 'backup') return <Suspense fallback="読み込み中…"><Backup /></Suspense>
  if (params.get('view') === 'preview') return <Suspense fallback="読み込み中…"><Preview /></Suspense>
  if (PixelLab && !params.has('view')) return <Suspense fallback="準備中…"><PixelLab /></Suspense>
  if (prototype === 'capture') return <Prototype />
  if (prototype === 'sample') return <Sample wide={params.has('wide')} short={params.has('short')} />
  if (params.get('view') === 'receipts') return <ReceiptLibrary />
  if (params.get('view') === 'capture') return <CaptureReceipt />
  if (params.get('view') === 'edit') return <EditReceipt id={params.get('receipt') ?? ''} />
  if (params.get('view') === 'import') return <ImportReceipt />

  return (
    <main className="launch">
      <div className="launch__content">
        <h1>{officialName}</h1>
        <p>バージョン {__APP_VERSION__}</p>
        <a className="receipt-entry" href="?view=capture">レシートを撮影</a>{' '}
        <a className="receipt-entry" href="?view=import">画像を取り込む</a>{' '}
        <a className="receipt-entry" href="?view=receipts">レシート一覧</a>
        <a className="receipt-entry" href="?view=backup">全件バックアップ</a>
      </div>
    </main>
  )
}
