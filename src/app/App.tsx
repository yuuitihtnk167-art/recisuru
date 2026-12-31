import { Prototype } from '../prototype/p07/Prototype'
import { Sample } from '../prototype/p07/Sample'
import { CaptureReceipt } from '../receipts/CaptureReceipt'
import { ReceiptLibrary } from '../receipts/ReceiptLibrary'
import { EditReceipt } from '../receipts/EditReceipt'
import { ImportReceipt } from '../receipts/ImportReceipt'
import { Backups, Header, Home, Settings } from './Shell'
import { follow, receiptListEntry, useRoute } from './navigation'
import { lazy, Suspense } from 'react'
import '../backup/backup.css'

const Backup = lazy(() => import('../backup/Backup'))
const Update = lazy(() => import('../backup/UpdateBackup'))
const Preview = lazy(() => import('../backup/Preview'))
const PixelLab = import.meta.env.MODE === 'pixel' ? lazy(() => import('../backup/PixelLab')) : null

export function App() {
  const route = useRoute()
  const params = new URLSearchParams(route.search)
  if (PixelLab && params.get('view') === 'lab') return <Suspense fallback="準備中…"><PixelLab /></Suspense>
  return <div className="app-shell" onClick={follow}>
    <Header params={params} overlay={route.layer} />
    <Screen key={params.get('view')} params={params} />
  </div>
}

function Screen({ params }: { params: URLSearchParams }) {
  if (params.get('view') === 'settings') return <Settings />
  if (params.get('view') === 'backups') return <Backups />
  const prototype = params.get('p07')
  if (params.get('view') === 'backup') return <Suspense fallback="読み込み中…"><Backup /></Suspense>
  if (params.get('view') === 'update') return <Suspense fallback="読み込み中…"><Update /></Suspense>
  if (params.get('view') === 'preview') return <Suspense fallback="読み込み中…"><Preview /></Suspense>
  if (prototype === 'capture') return <Prototype />
  if (prototype === 'sample') return <Sample wide={params.has('wide')} short={params.has('short')} />
  if (params.get('view') === 'receipts') return <ReceiptLibrary key={params.get('trash') === '1' ? 'trash' : receiptListEntry()?.saveCount ?? 0} />
  if (params.get('view') === 'capture') return <CaptureReceipt />
  if (params.get('view') === 'edit') return <EditReceipt id={params.get('receipt') ?? ''} />
  if (params.get('view') === 'import') return <ImportReceipt />

  return <Home />
}
