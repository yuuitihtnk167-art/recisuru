import { officialName } from './identity'

export function App() {
  return (
    <main className="launch">
      <div className="launch__content">
        <h1>{officialName}</h1>
        <p>バージョン {__APP_VERSION__}</p>
      </div>
    </main>
  )
}
