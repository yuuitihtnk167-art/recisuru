import { Prototype } from '../prototype/p07/Prototype'
import { Sample } from '../prototype/p07/Sample'
import { CaptureReceipt } from '../receipts/CaptureReceipt'
import { ReceiptLibrary } from '../receipts/ReceiptLibrary'
import { officialName } from './identity'

export function App() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
  const prototype = params.get('p07')
  if (prototype === 'capture') return <Prototype />
  if (prototype === 'sample') return <Sample wide={params.has('wide')} short={params.has('short')} />
  if (params.get('view') === 'receipts') return <ReceiptLibrary />
  if (params.get('view') === 'capture') return <CaptureReceipt />

  return (
    <main className="launch">
      <div className="launch__content">
        <h1>{officialName}</h1>
        <p>バージョン {__APP_VERSION__}</p>
        <a className="receipt-entry" href="?view=capture">レシートを撮影</a>{' '}
        <a className="receipt-entry" href="?view=receipts">レシート一覧</a>
      </div>
    </main>
  )
}
