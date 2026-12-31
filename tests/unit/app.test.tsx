import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { version } from '../../package.json'
import { Settings } from '../../src/app/Shell'
import { App } from '../../src/app/App'

describe('起動画面', () => {
  it('ホームから撮影と設定を開ける', () => {
    const markup = renderToStaticMarkup(<App />)
    expect(markup).toContain('?view=capture')
    expect(markup).toContain('?view=settings')
  })
  it('設定に正式名称とパッケージのバージョンを表示する', () => {
    const markup = renderToStaticMarkup(<Settings />)
    expect(markup).toContain('<h2>レシートカンリスルンジャー</h2>')
    expect(markup).toContain(`バージョン ${version}`)
  })
})
