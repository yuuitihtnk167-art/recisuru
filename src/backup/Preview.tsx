import { back, layer, useLocalBack, useProtection } from '../app/navigation'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { groupParts, inspectPart, InspectionError, type CheckedPart, type InspectionProgress } from './inspect'
import type { SortOrder } from '../receipts/storage'
import { Detail, Photo } from './Detail'
import { Plan } from './Review'
import { compare, selectionKey, type Comparison } from './plan'

const sources = new Map([['dev', '開発版'], ['public', '公開版'], ['test', 'テスト版']])
type Group = ReturnType<typeof groupParts>[number]
const size = (bytes: number) => bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1048576).toFixed(2) + ' MiB'

const amount = (value: number | null) => value === null ? '金額未入力' : value.toLocaleString('ja-JP') + '円'
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replaceAll(',', '').replaceAll('/', '-')

function archiveRows(groups: Group[]) {
  return groups.flatMap(({ list, missing, m }) => missing.length ? [] : list.flatMap(({ data, file }) => {
    const versions = new Map(data.versions.map(v => [v.imageVersionId, v]))
    const assets = new Map(data.assets.map(a => [a.assetId, a.blob]))
    const categories = new Map(data.categories.map(c => [c.categoryId, c.name]))
    return data.receipts.map(r => {
      const category = categories.get(r.categoryId ?? '') ?? '未分類'
      const id = versions.get(r.currentImageVersionId)!.displayAssetIds[0]
      const title = r.merchant || '店舗名未入力'
      const date = r.purchaseDate ?? '購入日未入力'
      const text = normalize([title, date, amount(r.totalYen), category, r.memo].join(' '))
      return { key: selectionKey(m.setId, r.receiptId), data, r, title, date, category, text,
        photo: assets.get(id)!, filename: file.name }
    })
  }))
}
type Row = ReturnType<typeof archiveRows>[number]

function Receipts({ rows, multiple, selected, open, selection, select, begin, checking, complete }: {
  complete: boolean; selection?: Set<string>; select: (value?: Set<string>) => void; begin: () => void; checking: boolean
  rows: Row[]; multiple: boolean; selected?: string; open: (row: Row) => void
}) {
  const [query, setQuery] = useState('')
  const [order, setOrder] = useState<SortOrder>('newest')
  const [limit, setLimit] = useState(24)
  const matches = useMemo(() => {
    const terms = normalize(query).trim().split(/\s+/)
    return rows.filter(row => terms.every(term => row.text.includes(term))).sort(({ r: a }, { r: b }) => {
      const saved = b.createdAt.localeCompare(a.createdAt) || b.receiptId.localeCompare(a.receiptId)
      if (order === 'saved' || (!a.purchaseDate && !b.purchaseDate)) return saved
      if (!a.purchaseDate || !b.purchaseDate) return a.purchaseDate ? -1 : 1
      return (order === 'oldest' ? -1 : 1) * (b.purchaseDate.localeCompare(a.purchaseDate) || saved)
    })
  }, [rows, query, order])
  return <div className="archive-list">
    {complete && !selection && <button className="start-select" onClick={() => select(new Set())}>復元するレシートを選ぶ</button>}
    <label>レシートを検索
      <input type="search" value={query} placeholder="店舗名・日付・金額・メモなど"
        onChange={e => { setQuery(e.target.value); setLimit(24) }} />
    </label>
    <div className="archive-controls">
      <b aria-live="polite">{matches.length}件</b>
      <label className="receipt-sort">並び順<select value={order}
        onChange={e => { setOrder(e.target.value as SortOrder); setLimit(24) }}>
        <option value="newest">購入日の新しい順</option><option value="oldest">購入日の古い順</option>
        <option value="saved">保存の新しい順</option>
      </select></label>
    </div>
    {selection && <div className="archive-selection">
      <div><b role="status">{selection.size}件選択中</b>
        <button onClick={() => select(undefined)}>選択を終了</button></div>
      <div>
        <button disabled={!matches.length} onClick={() => select(new Set([...selection, ...matches.map(row => row.key)]))}>
          {query.trim() ? '検索結果を全件選択' : '全件選択'}</button>
        <button disabled={!selection.size} onClick={() => select(new Set())}>選択解除</button>
      </div>
    </div>}
    {!matches.length && <><p>該当するレシートがありません。</p>
      <button onClick={() => setQuery('')}>検索をクリア</button></>}
    <ul className="receipt-list">
      {matches.slice(0, limit).map(row => <li key={row.key}>
        <button className="receipt-card" aria-current={!selection && row.key === selected || undefined}
          aria-pressed={selection?.has(row.key)} onClick={() => {
            if (!selection) return open(row)
            const next = new Set(selection)
            if (next.has(row.key)) next.delete(row.key)
            else next.add(row.key)
            select(next)
          }}>
          <span className="receipt-thumbnail"><Photo blob={row.photo} label="" /></span>
          <span className="receipt-caption">
            <strong>{row.title}</strong><b>{amount(row.r.totalYen)}</b>
            <small>{row.date} · {row.category}{row.r.originalAssetIds.length > 1 && ' · 長尺'}</small>
            {multiple && <small>{row.filename}</small>}
          </span><span aria-hidden="true">{selection ? selection.has(row.key) ? '✓' : '□' : '›'}</span>
        </button>
      </li>)}
    </ul>
    {matches.length > limit && <button onClick={() => setLimit(limit + 24)}>さらに表示</button>}
    {selection && !checking && <div className="archive-restore">
      <button className="receipt-primary" disabled={!selection.size} onClick={begin}>選択したレシートを復元（{selection.size}件）</button>
    </div>}
  </div>
}

type Status = InspectionProgress & { file: number; count: number; started: number }

function Progress({ status, cancel }: { status: Status; cancel: () => void }) {
  const { file, count, started, stage, done, total } = status
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(Math.floor((performance.now() - started) / 1000)), 500)
    return () => window.clearInterval(timer)
  }, [started])
  const zip = stage === 'ZIP全体を照合中'
  return <div className="inspection">
    <div role="status">{file} / {count}冊　{stage}</div>
    {done !== undefined && total !== undefined && total > 0 && <>
      <progress aria-label={stage} value={done} max={total} />
      <div>{zip ? size(done) + ' / ' + size(total) + '（' + Math.floor(100 * done / total) + '%）'
        : done + ' / ' + total + '枚'}</div>
    </>}
    <p>経過時間　{Math.floor(elapsed / 60)}分{elapsed % 60}秒</p>
    <button onClick={cancel}>中止</button>
  </div>
}

export default function Preview() {
  const [selection, select] = useState<Set<string>>()
  const [detail, setDetail] = useState<Row>()
  const [selected, setSelected] = useState<string>()
  const position = useRef<number | undefined>(undefined)
  const [comparison, setComparison] = useState<Comparison>()
  const [checking, setChecking] = useState('')
  const [parts, setParts] = useState<CheckedPart[]>([])
  const [status, setStatus] = useState<Status>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const busy = useRef<AbortController | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  useLocalBack(!!selection && !comparison && !checking, () => select(undefined))
  useProtection(false, !!status || !!checking)
  const groups = useMemo(() => groupParts(parts), [parts])
  const rows = useMemo(() => archiveRows(groups), [groups])
  const complete = groups.length > 0 && groups.every(g => !g.missing.length)
  useLayoutEffect(() => {
    if (detail || comparison) {
      window.scrollTo(0, 0)
    } else if (position.current !== undefined) {
      document.querySelector<HTMLElement>('.archive-list [aria-current=true]')?.focus({ preventScroll: true })
      window.scrollTo(0, position.current)
      position.current = undefined
    }
  }, [detail, comparison])

  function open(row: Row) {
    position.current = window.scrollY
    layer('archive', () => setDetail(undefined))
    setSelected(row.key)
    setDetail(row)
  }

  useEffect(() => () => busy.current?.abort(), [])

  async function choose(files: File[]) {
    if (busy.current || !files.length) return
    const controller = new AbortController()
    const { signal } = controller
    const started = performance.now()
    busy.current = controller
    setError('')
    setNotice('')
    let name = ''
    try {
      if (files.length + parts.length > 1000) throw new InspectionError('一度に選べるのは合計1,000冊までです。')
      const next = [...parts]
      for (const [i, file] of files.entries()) {
        name = file.name
        const part = await inspectPart(file, signal, p => {
          setStatus({ ...p, file: i + 1, count: files.length, started })
        })
        signal.throwIfAborted()
        next.push(part)
      }
      name = ''
      setStatus({ file: files.length, count: files.length, started, stage: '分冊の組み合わせを確認中' })
      await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const unique = groupParts(next).flatMap(g => g.list)
      if (unique.length < next.length) setNotice('同じZIPは1冊として数えました。')
      setParts(unique)
    } catch (e) {
      if (signal.aborted) setNotice('確認を中止しました。今回の選択は追加していません。')
      else setError((name ? name + '　' : '') + (e instanceof InspectionError ? e.message : 'ZIPの破損や画像・管理情報の不備がないか確認してください。') +
        ' 今回選んだファイルは追加していません。')
    } finally { busy.current = null; setStatus(undefined) }
  }

  async function start() {
    if (busy.current) return
    const controller = new AbortController()
    busy.current = controller
    setError('')
    setNotice('')
    position.current = window.scrollY
    window.scrollTo(0, 0)
    setChecking('保存先を確認中')
    try {
      const result = await compare(parts, controller.signal, (done, total) =>
        setChecking('保存済み画像を照合中　' + done + ' / ' + total + '枚'), selection)
      controller.signal.throwIfAborted()
      layer('plan', () => setComparison(undefined))
      setComparison(result)
      window.scrollTo(0, 0)
    } catch {
      if (controller.signal.aborted) setNotice('比較を中止しました。ZIPの選択は残っています。')
      else setError('保存先の読み取り・画像の照合に失敗したか、保存内容が変わりました。再度確認してください。')
    } finally {
      busy.current = null
      setChecking('')
    }
  }

  return <>
    {comparison && <Plan restoring={!!selection} input={comparison} back={() => back(false, false)} />}
    {detail && <main className="backup preview archive-detail"><div>
      <h1>{detail.title}</h1>
      <strong>{detail.date}　{amount(detail.r.totalYen)}</strong>
      <Detail data={detail.data} receipt={detail.r} archive />
      <p>{detail.filename}</p>
    </div></main>}
    <main hidden={!!detail || !!comparison} className="backup preview receipt-library archive"><div>
      <h1>過去のレシートを見る</h1>
      {!parts.length && !status && <p>Google Driveや端末に保存したバックアップを開けます。端末のレシートは変わりません。</p>}
      <input aria-label="確認するバックアップZIP" ref={picker} hidden type="file" accept=".zip,application/zip" multiple disabled={!!status || !!checking} onChange={e => {
        const files = Array.from(e.currentTarget.files ?? [])
        e.currentTarget.value = ''
        void choose(files)
      }} />
      {status ? <Progress status={status} cancel={() => busy.current?.abort()} /> :
        <div className="archive-picker">
          {rows.length > 0 && <span className="verified">✓ 内容を確認しました</span>}
          {!selection && <button className={!rows.length ? 'receipt-primary' : ''} disabled={!!checking} onClick={() => picker.current?.click()}>
            {parts.length ? 'ZIPを追加する' : 'ZIPを選ぶ'}
          </button>}
        </div>}
      {checking && <div className="archive-check"><p role="status">{checking}</p><button onClick={() => busy.current?.abort()}>比較を中止</button></div>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <div inert={!!status || !!checking}>
        {!selection && groups.map(({ m, missing, list, count, images, bytes }) => <div key={m.setId}>
          {missing.length > 0 && <p role="alert">{list[0].file.name}　{missing.join('、')}冊目が不足しています。追加してください。</p>}
          <details>
            <summary>選択したファイル（{list.length}冊）{groups.length > 1 && '　' + list[0].file.name}</summary>
            <p>{sources.get(m.source)}　{new Date(m.createdAt).toLocaleString('ja-JP')}</p>
            <p>{count} / {m.totalCount}件　画像 {images}枚・ZIP {size(bytes)}</p>
            {!missing.length && <p>全{m.totalParts}冊の内容を確認しました</p>}
            {list.map(p => <div key={p.manifest.part}>
              <p>{p.manifest.part}冊目　{p.file.name}（{size(p.file.size)}）</p>
              <button onClick={() => {
                setParts(parts.filter(item => p !== item))
                setError('')
                setNotice('選択から外しました。元のZIPは残っています。')
              }}>{p.manifest.part}冊目を選択から外す</button>
            </div>)}
          </details>
        </div>)}
        {rows.length > 0 && <Receipts complete={complete} selection={selection} select={select} begin={start} checking={!!checking}
          rows={rows} multiple={groups.length > 1} selected={selected} open={open} />}
      </div>
      {!status && complete && !selection && !checking &&
        <button className="archive-plan" onClick={start}>取り込み予定を確認</button>}
    </div></main>
  </>
}
