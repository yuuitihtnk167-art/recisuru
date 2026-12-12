import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { version } from '../../package.json'
import { App } from '../../src/app/App'

describe('起動画面', () => {
  it('正式名称とパッケージのバージョンを表示する', () => {
    const markup = renderToStaticMarkup(<App />)

    expect(markup).toContain('<h1>レシートカンリスルンジャー</h1>')
    expect(markup).toContain(`バージョン ${version}`)
  })
})
