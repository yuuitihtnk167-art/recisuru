import { useEffect, useMemo, useRef, useState } from 'react'
import { groupParts, inspectPart, InspectionError, type CheckedPart, type InspectionProgress } from './inspect'
import type { Receipt } from '../receipts/storage'

const sources = new Map([['dev', '開発版'], ['public', '公開版'], ['test', 'テスト版']])
type Group = ReturnType<typeof groupParts>[number]
const size = (bytes: number) => bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1048576).toFixed(2) + ' MiB'

function Photo({ blob, label }: { blob: Blob; label: string }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  if (failed) return <p role="alert">画像を開けません。ZIPを選び直してください。</p>
  return src ? <img src={src} alt={label} onError={() => setFailed(true)} /> : null
}

function Detail({ data, receipt: r }: { data: CheckedPart['data']; receipt: Receipt }) {
  const current = data.versions.find(v => v.imageVersionId === r.currentImageVersionId)!
  const prior = data.versions.find(v => v.imageVersionId === r.previousImageVersionId)
  const pages = [
    ...current.displayAssetIds.map(id => ({ id, kind: '仕上がり' })),
    ...r.originalAssetIds.map(id => ({ id, kind: '原本' })),
    ...(prior?.displayAssetIds ?? []).map(id => ({ id, kind: '直前の仕上がり' })),
  ]
  const [index, setIndex] = useState(0)
  const page = pages[index]
  const asset = data.assets.find(a => a.assetId === page.id)!
  return <div className="preview-detail">
    <p>カテゴリー　{data.categories.find(c => c.categoryId === r.categoryId)?.name ?? '未分類'}</p>
    <p>メモ　{r.memo || 'なし'}</p>
    <p>更新　{new Date(r.updatedAt).toLocaleString('ja-JP')}</p>
    <label>画像を切り替え
      <select value={index} onChange={e => setIndex(Number(e.target.value))}>
        {pages.map(({ kind }, i) => <option key={i} value={i}>{i + 1} / {pages.length}　{kind}</option>)}
      </select>
    </label>
    <Photo key={index} blob={asset.blob} label={page.kind + 'のプレビュー'} />
  </div>
}

function Receipts({ group }: { group: Group }) {
  const [open, setOpen] = useState('')
  const [page, setPage] = useState(0)
  const rows = group.list.flatMap(({ data }) => data.receipts.map(r => ({ data, r })))
  const pages = Math.ceil(rows.length / 12)
  return <>
    <h2>レシートのプレビュー</h2>
    {rows.slice(page * 12, page * 12 + 12).map(({ data, r }) =>
      <div className="preview-row" key={r.receiptId}>
        <button aria-expanded={open === r.receiptId} onClick={() => setOpen(open === r.receiptId ? '' : r.receiptId)}>
          <b>{r.merchant || '店舗名未入力'}</b>
          <span>{r.purchaseDate ?? '購入日未入力'}　{r.totalYen === null ? '金額未入力' : r.totalYen.toLocaleString('ja-JP') + '円'}</span>
        </button>
        {open === r.receiptId && <Detail data={data} receipt={r} />}
      </div>)}
    {pages > 1 && <nav aria-label="レシートのページ">
      <button disabled={!page} onClick={() => setPage(page - 1)}>前へ</button>
      <span>{page + 1} / {pages}</span>
      <button disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>次へ</button>
    </nav>}
  </>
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
  const [parts, setParts] = useState<CheckedPart[]>([])
  const [status, setStatus] = useState<Status>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const busy = useRef<AbortController | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const groups = useMemo(() => groupParts(parts), [parts])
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

  return <main className="backup preview"><div>
    <a href="?view=backup">‹ 全件バックアップ</a>
    <h1>バックアップZIPの内容を確認</h1>
    <p>解凍せずに、分冊をまとめて選べます。プレビューのみで、レシートは登録されません。</p>
    <section>
      <p>大きなZIPは確認に数分かかることがあります。画面を開いたままお待ちください。</p>
      <button disabled={!!status} onClick={() => picker.current?.click()}>
        {parts.length ? 'ZIPを追加する' : 'ZIPを選ぶ'}
      </button>
      <input ref={picker} hidden type="file" accept=".zip,application/zip" multiple disabled={!!status} onChange={e => {
        const files = Array.from(e.currentTarget.files ?? [])
        e.currentTarget.value = ''
        void choose(files)
      }} />
      {status ? <Progress status={status} cancel={() => busy.current?.abort()} /> : <div role="status">{notice}</div>}
      {error && <p role="alert">{error}</p>}
    </section>
    {groups.map(group => {
      const { m, missing, list, count, images, bytes } = group
      return <section key={m.setId}>
        <h2>{sources.get(m.source)}　{new Date(m.createdAt).toLocaleString('ja-JP')}</h2>
        <p>{list.length} / {m.totalParts}冊　{count} / {m.totalCount}件</p>
        <p>選択分の画像 {images}枚・ZIP {size(bytes)}</p>
        {missing.length ? <p role="alert">{missing.join('、')}冊目が不足しています。追加してください。</p>
          : <p className="verified" role="status">全{m.totalParts}冊の内容を確認しました</p>}
        <details><summary>選択したファイル</summary>
          {list.map(p => <div key={p.manifest.part}>
            <p>{p.manifest.part}冊目　{p.file.name}（{size(p.file.size)}）</p>
            <button disabled={!!status} onClick={() => {
              setParts(parts.filter(item => p !== item))
              setError('')
              setNotice('選択から外しました。元のZIPは残っています。')
            }}>{p.manifest.part}冊目を選択から外す</button>
          </div>)}
        </details>
        {!missing.length && <Receipts group={group} />}
      </section>
    })}
  </div></main>
}
