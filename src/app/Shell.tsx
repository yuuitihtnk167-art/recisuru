import { useState } from 'react'
import { officialName } from './identity'
import { back } from './navigation'
import hero from './home.svg'
import './shell.css'

const icons = {
 camera:'M2 7h5l2-3h6l2 3h5v13H2z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 list:'M5 3h14v18l-4-2-3 2-3-2-4 2z M9 8h6M9 13h6',
 photo:'M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4 M15 8h1',
 cloud:'M7 18a5 5 0 1 1-1-10 7 7 0 0 1 13 2 4 4 0 0 1-1 8 M12 21V11m-4 4 4-4 4 4',
 gear:'M3 6h6m4 0h8M3 18h9m4 0h5M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M16 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 home:'M2 11 12 2l10 9M5 9v12h5v-7h4v7h5V9',
 back:'M14 5l-7 7 7 7',next:'M9 5l7 7-7 7',
 update:'M20 7a9 9 0 1 0 1 8M20 2v6h-6 M8 12l3 3 5-6',
 archive:'M3 6h18v15H3z M2 3h20v4H2z M9 11h6',
}

type SymbolName = keyof typeof icons

function Icon({ name }: { name: SymbolName }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
    <path d={icons[name]} />
  </svg>
}

function Action({ href, name, label, primary }: { href: string; name: SymbolName; label: string; primary?: boolean }) {
  return <a href={href} className={primary ? 'main-action' : 'menu-action'}>
    <Icon name={name}/>{label}{!primary && <Icon name="next"/>}
  </a>
}

export function Header({ params, overlay }: { params: URLSearchParams; overlay?: string }) {
  const view = params.get('view')
  const home = !view && !params.has('p07')
  const receipts = view === 'receipts'
  const detail = receipts && params.has('receipt')
  const trash = receipts && params.has('trash')
  const label = overlay === 'archive' ? '一覧に戻る' : overlay ? '戻る' : detail ? (trash ? 'ゴミ箱に戻る' : '一覧に戻る') : '戻る'
  return <header className="app-bar"><nav aria-label="画面移動">
    {home ? <><strong role="heading" aria-level={1}>ホーム</strong><a href="?view=settings"><Icon name="gear"/>設定</a></> : <>
      {trash && !detail && !overlay ? <a href="?view=receipts"><Icon name="back"/>一覧に戻る</a>
        : <button type="button" onClick={() => back()}><Icon name="back"/>{label}</button>}
      <button type="button" onClick={() => back(true)}><Icon name="home"/>ホーム</button>
    </>}
  </nav></header>
}

export function Home() {
  return <main className="app-menu">
    <div className="home-art"><img src={hero} alt="" /></div>
    <Action name="camera" href="?view=capture" label="レシートを撮影" primary/>
    <Action name="list" href="?view=receipts" label="保存したレシートを見る"/>
    <Action name="photo" href="?view=import" label="画像を取り込む"/>
    <Action name="cloud" href="?view=backups" label="バックアップ"/>
  </main>
}

export function Backups() {
  return <main className="app-menu">
    <h1>バックアップ</h1>
    <Action name="cloud" href="?view=backup" label="バックアップする" primary/>
    <Action name="archive" href="?view=preview" label="過去のレシートを見る"/>
    <Action name="update" href="?view=update" label="元のバックアップを更新する"/>
  </main>
}

export function Settings() {
  const [mode, setMode] = useState(typeof document === 'undefined' ? '' : document.documentElement.dataset.mode ?? '')
  const [size, setSize] = useState(typeof document === 'undefined' ? '' : document.documentElement.style.fontSize)
  return <main className="app-menu"><h1>設定</h1>
    <label>画面の明るさ<select value={mode} onChange={event => {
      const value = event.target.value
      document.documentElement.dataset.mode = value
      setMode(value)
    }}><option value="">端末に合わせる</option><option value="light">ライト</option><option value="dark">ダーク</option></select></label>
    <label>文字の大きさ<select value={size} onChange={event => {
      const value = event.target.value
      document.documentElement.style.fontSize = value
      setSize(value)
    }}><option value="">標準</option><option value="130%">大きめ</option><option value="200%">特大</option></select></label>
    <p>表示の変更は再読み込みまで有効です。</p>
    <h2>{officialName}</h2><p>バージョン {__APP_VERSION__}</p>
  </main>
}
