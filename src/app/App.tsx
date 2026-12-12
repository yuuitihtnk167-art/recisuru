import { Prototype } from '../prototype/p07/Prototype'
import { Sample } from '../prototype/p07/Sample'
import { officialName } from './identity'

export function App() {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
  const prototype = params.get('p07')
  if (prototype === 'capture') return <Prototype />
  if (prototype === 'sample') return <Sample wide={params.has('wide')} short={params.has('short')} />

  return (
    <main className="launch">
      <div className="launch__content">
        <h1>{officialName}</h1>
        <p>バージョン {__APP_VERSION__}</p>
      </div>
    </main>
  )
}
