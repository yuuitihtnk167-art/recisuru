import { useState } from 'react'
import type { CaptureDiagnostics } from './captureQuality'

export const recentReadingLimit = 100
const labels = { pass: '許容', block: '撮影禁止', idle: '参考・未評価', guide: '注意・撮影可' }

export function QualityDiagnostics({ history, stale }: { history: CaptureDiagnostics[]; stale: boolean }) {
  const [copyStatus, setCopyStatus] = useState('')
  const current = history.at(-1)
  const blocked = new Map<string, number>()
  const cautioned = new Map<string, number>()
  const leading = new Map<string, number>()
  for (const sample of history) {
    if (sample.leadingBlocker) leading.set(sample.leadingBlocker, (leading.get(sample.leadingBlocker) ?? 0) + 1)
    for (const { name, state } of sample.readings) {
      if (state === 'block') blocked.set(name, (blocked.get(name) ?? 0) + 1)
      if (state === 'guide') cautioned.set(name, (cautioned.get(name) ?? 0) + 1)
    }
  }
  const state = stale ? '新しい映像を待っています' : current?.guide.label ?? '測定待ち'
  const totals = [
    ...[...blocked].sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `禁止 ${name} ${count}回（最初の停止理由 ${leading.get(name) ?? 0}回）`),
    ...[...cautioned].sort((a, b) => b[1] - a[1]).map(([name, count]) => `注意 ${name} ${count}回`),
  ]
  const metadata = current ? (current.mode === 'short' ? '短尺' : '長尺') : ''
  return (
    <details className="p07-settings p07-quality-diagnostics">
      <summary>撮影判定の測定値（開発用）</summary>
      <p>{metadata} {state}{!stale && current && (current.leadingBlocker
        ? `・最初の停止理由 ${current.leadingBlocker}`
        : current.leadingNotice ? `・最初の注意 ${current.leadingNotice}` : '')}</p>
      {current && (
        <>
          <div className="p07-quality-table">
            <table>
              <thead><tr><th scope="col">項目</th><th scope="col">測定値</th><th scope="col">許容範囲</th><th scope="col">判定</th></tr></thead>
              <tbody>{current.readings.map(({ name, value, limit, state }) => (
                <tr key={name} data-reading-state={state}>
                  <th scope="row">{name}</th><td>{value}</td><td>{limit}</td><td>{labels[state]}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p>直近 {history.length} フレームの禁止・注意の回数</p>
          {totals.length > 0 && <ul>{totals.map((entry) => <li key={entry}>{entry}</li>)}</ul>}
          <button type="button" onClick={async () => {
            const lines = [metadata, state, `最初の停止理由 ${current.leadingBlocker ?? 'なし'}`, `最初の注意 ${current.leadingNotice ?? 'なし'}`,
              ...current.readings.map(({ name, value, limit, state }) => `${name}\t${value}\t${limit}\t${labels[state]}`),
              `直近 ${history.length} フレーム`, ...totals]
            try {
              await navigator.clipboard.writeText(lines.join('\n'))
              setCopyStatus('測定値をコピーしました。')
            } catch {
              setCopyStatus('コピーできませんでした。表の測定値を確認してください。')
            }
          }}>測定値をコピー</button>
          {copyStatus && <p role="status">{copyStatus}</p>}
        </>
      )}
    </details>
  )
}
