import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { startNavigation } from './app/navigation'
import { App } from './app/App'
import './shared/ui/theme.css'

// LAN HTTP lacks randomUUID. Only the isolated dummy build needs this fallback.
if (import.meta.env.MODE === 'pixel' && !crypto.randomUUID) {
  Object.defineProperty(crypto, 'randomUUID', { value: () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 15) | 64
    bytes[8] = (bytes[8] & 63) | 128
    const hex = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
  } })
}

const container = document.getElementById('root')

if (!container) {
  throw new Error('アプリの表示先が見つかりません')
}

startNavigation()
createRoot(container).render(
  <StrictMode>
    {import.meta.env.MODE === 'pixel' && <div style={{ textAlign: 'center', padding: '.45rem', background: '#854d0e', color: 'white' }}>P13 テスト専用・見本データのみ</div>}
    <App />
  </StrictMode>,
)
