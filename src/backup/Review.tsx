import { showRestored, useLocalBack, useProtection } from '../app/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { restore } from './restore'
import { Detail } from './Detail'
import { categoryKey, classify, differences, indexRows, pair, summarize,
  type Choice, type Comparison, type Index, type Mapping } from './plan'

type Entry = Index['all'][number]
const size = (bytes: number) => bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : (bytes / 1e6).toFixed(2) + ' MB'
const sources = new Map([['dev', '開発版'], ['public', '公開版'], ['test', 'テスト版']])
function title(row: Entry) {
  return (row.part ? '候補' : row.inTrash ? 'ゴミ箱' : '保存済み') + ' #' + (row.i + 1) + '　' + (row.r.merchant || '店舗名未入力')
}
function cardCategory(row: Entry) {
  return row.target === undefined ? '未解決' : row.target?.name ?? '未分類'
}

function Card({ row }: { row: Entry }) {
  const { r, part, data } = row
  return <section>
    <h2>{title(row)}</h2>
    <p>作成元　{part ? sources.get(part.manifest.source) + '・' + part.manifest.setId : 'この保存先・' + location.origin}</p>
    <p>{r.purchaseDate ?? '購入日未入力'}　{r.totalYen === null ? '金額未入力' : r.totalYen.toLocaleString('ja-JP') + '円'}</p>
    <p>ID　{r.receiptId}　更新番号 {r.revision}</p>
    <p>登録　{r.createdAt}</p>
    <p>更新　{r.updatedAt}</p>
    {row.inTrash && <p>削除日時　{new Date(r.trashedAt!).toLocaleString('ja-JP')}</p>}
    {part && <p>分類予定　{cardCategory(row)}</p>}
    {row.category && <p>元の分類ID　{row.category.categoryId}</p>}
    <details><summary>編集履歴（{row.previous ? '現在・直前' : '現在のみ'}）</summary>
      {[row.current, row.previous].map((v, i) => v && <div key={i}>
        <p>{i ? '直前版' : '現在版'}　{v.createdAt}</p>
        <p>編集条件 v{v.recipeVersion}　{JSON.stringify(v.recipe)}</p>
        <p>仕上がり　{v.display.map(a => a.width + ' × ' + a.height).join('、')}</p>
      </div>)}
    </details>
    <Detail data={data} receipt={r} />
  </section>
}

function ComparisonView({ a, b, hint, choice, decide }: {
  a: Entry; b: Entry; hint: boolean; choice?: Choice; decide: (choice?: Choice) => void
}) {
  function positions(row: Entry) {
    const result = new Map<string, number[]>()
    row.original.forEach((hash, i) => {
      if (!hash) return
      if (!result.has(hash)) result.set(hash, [])
      result.get(hash)!.push(i + 1)
    })
    return result
  }
  const lower = positions(b)
  const matches = Array.from(positions(a)).flatMap(([h, pages]) =>
    lower.has(h) ? ['上の' + pages.join('・') + '枚目 ↔ 下の' + lower.get(h)!.join('・') + '枚目'] : [])
  const diff = differences(a, b)
  if (a.target?.categoryId !== b.target?.categoryId || cardCategory(a) !== cardCategory(b)) diff.push('カテゴリー')
  return <>
    <section>
      <h2>{a.inTrash ? 'ゴミ箱に同じIDまたは原本があります' : hint ? '参考・購入日、店舗名、金額が一致' : a.r.receiptId === b.r.receiptId ? '同じIDで内容に差があります' : '原本が一致しています'}</h2>
      {matches.length > 0 && <p>原本の一致箇所　{matches.join('、')}</p>}
      <p>違う項目　{diff.join('、') || (b.target === undefined ? '分類の確認が必要です' : 'なし')}</p>
      {hint && <p>この一致だけでは除外しません。</p>}
    </section>
    <Card key={a.i} row={a} />
    <Card key={b.i} row={b} />
    {!hint && <section>
      {a.inTrash ? <><p>二重登録を防ぐため保留しています。必要ならゴミ箱から元に戻し、再度比較してください。</p>
        <a href={'?view=receipts&trash=1&receipt=' + encodeURIComponent(a.r.receiptId)} target="_blank" rel="noopener">ゴミ箱で確認（別タブ）</a></>
        : a.target === undefined || b.target === undefined ? <p>先にカテゴリーを確認してください。</p> :
        <label className="preview-detail">この組み合わせの扱い
          <select value={choice ?? ''} onChange={e => {
            const value = e.target.value
            decide(!value ? undefined : value === 'both' ? 'both' : Number(value))
          }}>
            <option value="">保留</option>
            <option value={a.i}>{a.part ? '上の候補だけ残す' : '保存済みを残す（今回追加しない）'}</option>
            {a.part && <option value={b.i}>下の候補だけ残す</option>}
            <option value="both">両方残す</option>
          </select>
        </label>}
    </section>}
  </>
}

export function Plan({ input, back, restoring }: { restoring: boolean; input: Comparison; back: () => void }) {
  const [choices, setChoices] = useState(new Map<string, Choice>())
  const [mapping, setMapping] = useState(new Map<string, Mapping>())
  const [batch, setBatch] = useState(new Set<number>())
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState('')
  const [committing, setCommitting] = useState(false)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])
  useProtection(choices.size > 0 || mapping.size > 0, !!progress)
  const [free, setFree] = useState<number>()
  const [heldOnly, setHeldOnly] = useState(false)
  const [open, setOpen] = useState<number>()
  useLocalBack(open !== undefined, () => { setOpen(undefined); window.scrollTo(0, 0) })
  const comparison = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open !== undefined) {
      comparison.current?.focus({ preventScroll: true })
      comparison.current?.scrollIntoView()
    }
  }, [open])
  const [other, setOther] = useState<number>()
  const [page, setPage] = useState(0)
  useEffect(() => {
    navigator.storage?.estimate?.().then(({ quota, usage }) => {
      if (quota !== undefined && usage !== undefined) setFree(Math.max(0, quota - usage))
    }).catch(() => {})
  }, [])
  const { conflicts, resolved } = useMemo(() => classify(input.existing, input.categories, mapping), [input, mapping])
  const index = useMemo(() => indexRows(input, resolved), [input, resolved])
  const summary = useMemo(() => summarize(input, index, choices), [input, index, choices])
  const { added, identical, skipped, held, required, images, results } = summary
  const count = input.saved.length
  const rows = index.selected.filter((_, i) => !heldOnly || results[i].startsWith('保留'))
  const last = Math.max(0, Math.ceil(rows.length / 12) - 1)
  const start = Math.min(page, last) * 12
  const selected = open === undefined ? undefined : index.all[open]
  const { strong, hints } = selected ? index.matches(selected.i) : { strong: [], hints: [] }
  const partner = index.all[other ?? strong[0] ?? hints[0]]
  const planned = input.full && added === input.incoming.length
    ? new Set([...resolved.values()].map(categoryKey)) : summary.categories
  const reused = input.existing.filter(c => planned.has(categoryKey(c))).length
  function assign(key: string, value: Mapping) {
    setBatch(new Set())
    setMapping(new Map(mapping).set(key, value))
    setChoices(new Map())
    setOpen(undefined)
    setOther(undefined)
  }
  function eligible(row: Entry) {
    return row.target !== undefined && row.duplicate === undefined && !row.trashMatch &&
      !row.missingTarget && results[row.i - count] === '保留'
  }
  function decideBatch(keepBoth: boolean) {
    const next = new Map(choices)
    for (const i of batch) {
      for (const j of index.matches(i).strong) {
        if (!index.all[j].part || (keepBoth && batch.has(j))) {
          const key = pair(i, j)
          if (!next.has(key)) next.set(key, keepBoth ? 'both' : j)
        }
      }
    }
    setChoices(next)
    setBatch(new Set())
  }

  async function confirmRestore() {
    if (running.current || !added || committing) return
    const note = held ? '保留中の' + held + '件は復元しません。' : ''
    if (!confirm(added + '件を復元しますか？\n必要容量の目安 ' + size(required) +
      '\n' + note + '今のレシートと元のZIPは残ります。')) return
    const controller = new AbortController()
    running.current = controller
    setOpen(undefined)
    setMessage('')
    window.scrollTo(0, 0)
    let committingNow = false
    try {
      const ids = await restore(input, mapping, choices, controller.signal, (text, final) => {
        setProgress(text)
        if (final) { committingNow = true; setCommitting(true) }
      })
      showRestored(ids)
    } catch (e) {
      setMessage(controller.signal.aborted ? '中止しました。復元は行っていません。'
        : e instanceof DOMException && e.name === 'QuotaExceededError' ? '空き容量が不足しています。空き容量を確保してから再度お試しください。'
        : e instanceof Error && /[一-龥]/.test(e.message) ? e.message
        : committingNow ? '確定結果を確認できません。一覧を開き直してください。'
        : '復元できませんでした。ZIPと空き容量を確認してください。')
      setProgress('')
      setCommitting(false)
      running.current = null
    }
  }
  if (progress) return <main className="backup preview"><div>
    <h1>レシートを復元中</h1>
    <p role="status">{progress}</p>
    {!committing && <button onClick={() => running.current?.abort()}>中止</button>}
  </div></main>
  return <main className="backup preview"><div>
    {restoring ? <h1>復元する内容を確認</h1> : <>
      <button onClick={back}>ZIPの確認に戻る（比較・分類の選択をリセット）</button>
      <h1>{count ? '追加取り込み' : '復元'}の予定</h1>
      <p>確認時点の予定です。保存や上書きは行いません。</p>
      <p>保存先　{location.origin}</p>
    </>}
    {message && <p role="alert">{message}</p>}
    <section aria-live="polite">
      <h2>現在 {count}件 → 取り込み後 {count + added}件</h2>
      {input.trash.length > 0 && <p>ゴミ箱の{input.trash.length}件は現在件数に含めていません。</p>}
      <p>選択 {index.selected.length}件</p>
      <p>{restoring ? '復元予定' : '新規追加予定'} {added}件・画像 {images}枚</p>
      {(!restoring || identical > 0) && <p>{index.selected.some(r => r.restored !== undefined) ? '復元済み・完全一致で除外' : '完全一致で除外'} {identical}件</p>}
      {(!restoring || skipped > 0) && <p>本人の見送り {skipped}件</p>}
      {(!restoring || held > 0) && <p>保留 {held}件（追加予定に含めません）</p>}
      <p>必要容量の目安 {size(required)}</p>
      <p>空き容量の目安 {free === undefined ? '不明' : size(free)}</p>
      {free !== undefined && required > free && <p role="alert">空き容量が不足する見込みです。</p>}
      {restoring && (added ? <button disabled={free !== undefined && required > free} onClick={confirmRestore}>
        {held > 0 && '保留を除く'}{added}件を復元する</button>
        : <p>{held ? '保留中のレシートを確認してください。' : '新しく復元するレシートはありません。'}</p>)}
      <details><summary>容量の計算方法</summary>
        既存画像の複製と追加画像に、管理情報・縮小画像として1件256 KiBと全体の20%の余裕を仮定しています。実際の空きや必要量は異なる場合があります。
      </details>
    </section>
    {(!restoring || conflicts.length > 0 || planned.size > 0) && <section className="preview-detail">
      <h2>カテゴリー</h2>
      <p>新規 {planned.size - reused}件・再利用 {reused}件</p>
      {conflicts.length > 0 && <p>割り当てを変更すると比較の選択をリセットします。既存の名前は変わりません。</p>}
      {conflicts.map(({ key, c, options, target }) => {
        const choice = mapping.get(key)
        return <div key={key}>
          <label>{c.name}（ID {c.categoryId}）の割り当て
            <select value={choice?.name !== undefined ? 'new' : target ? choice?.target : ''}
              onChange={e => assign(key, e.target.value === 'new' ? { name: '' } : { target: e.target.value })}>
              <option value="">要確認</option>
              {options.map(o => <option key={categoryKey(o)} value={categoryKey(o)}>{o.name}（{o.categoryId}）</option>)}
              <option value="new">別名で新設</option>
            </select>
          </label>
          {choice?.name !== undefined && <label>新しいカテゴリー名
            <input value={choice.name} onChange={e => assign(key, { name: e.target.value })} />
          </label>}
          {!target && <p>未解決です。割り当て先か重複しない名前を指定してください。</p>}
        </div>
      })}
    </section>}
    <section>
      <h2>レシート別の予定</h2>
      {restoring && batch.size > 0 && <div className="batch-controls">
        <b>{batch.size}件選択中</b>
        {[...batch].some(i => index.matches(i).strong.some(j => (!index.all[j].part || batch.has(j)) && !choices.has(pair(i, j)))) &&
          <button onClick={() => decideBatch(true)}>選択分と保存済みを両方残す</button>}
        {[...batch].every(i => index.matches(i).strong.every(j => !index.all[j].part)) &&
          <button onClick={() => decideBatch(false)}>保存済みだけ残す</button>}
        <button onClick={() => setBatch(new Set())}>選択解除</button>
        <p>選択していない候補との比較は保留のままです。</p>
      </div>}
      {(!restoring || held > 0 || heldOnly) && <>
      <button aria-pressed={heldOnly} onClick={() => { setHeldOnly(!heldOnly); setPage(0) }}>
        {heldOnly ? '全件を表示' : '保留だけ表示'}</button></>}
      {rows.slice(start, start + 12).map(row => {
        const { i, duplicate } = row
        const links = index.matches(i)
        return <div className="preview-row" key={i}>
          {restoring && eligible(row) && <label className="batch-choice">
            <input type="checkbox" checked={batch.has(i)} onChange={e => {
              const next = new Set(batch)
              if (e.target.checked) next.add(i)
              else next.delete(i)
              setBatch(next)
            }} />{row.r.merchant || '店舗名未入力'}をまとめて選択
          </label>}
          {restoring && row.missingTarget && !row.trashMatch && duplicate === undefined &&
            <label className="batch-choice"><input type="checkbox" checked={choices.has(pair(i, i))}
              onChange={e => {
                const next = new Map(choices)
                if (e.target.checked) next.set(pair(i, i), 'both')
                else next.delete(pair(i, i))
                setChoices(next)
              }} />以前の復元先がないため、新しく復元する</label>}
          <button aria-expanded={open === i} onClick={() => { setOpen(open === i ? undefined : i); setOther(undefined) }}>
            <b>{restoring ? row.r.merchant || '店舗名未入力' : title(row)}</b>
            {restoring && <span>{row.r.purchaseDate ?? '購入日未入力'}　{row.r.totalYen === null ? '金額未入力' : row.r.totalYen.toLocaleString('ja-JP') + '円'}</span>}
            <span>{results[i - count]}　{cardCategory(row)}</span>
            {row.restored !== undefined ? <span>以前復元した版です。端末での変更は残ります。</span> : duplicate !== undefined ? <span>{title(index.all[duplicate])} とID・全内容が一致</span> :
              (!restoring || !!links.strong.length || !!links.hints.length) && <span>比較 {links.strong.length}件・参考 {links.hints.length}件</span>}
          </button>
        </div>
      })}
      {last > 0 && <nav aria-label="予定のページ">
        <button disabled={!start} onClick={() => setPage(start / 12 - 1)}>前へ</button>
        <span>{start / 12 + 1} / {last + 1}</span>
        <button disabled={page >= last} onClick={() => setPage(page + 1)}>次へ</button>
      </nav>}
    </section>
    <div ref={comparison} tabIndex={-1}>
    {selected && (selected.duplicate !== undefined || !partner ? <Card key={selected.i} row={selected} /> : <>
      <section className="preview-detail">
        <h2>{title(selected)} の比較</h2>
        <label>比較相手
          <select value={partner.i} onChange={e => setOther(Number(e.target.value))}>
            {[...strong, ...hints].map(j => <option key={j} value={j}>
              {title(index.all[j])}・{hints.includes(j) ? '参考' : choices.has(pair(j, selected.i)) ? '選択済み' : '保留'}
            </option>)}
          </select>
        </label>
      </section>
      <ComparisonView a={partner} b={selected} hint={hints.includes(partner.i)}
        choice={choices.get(pair(partner.i, selected.i))} decide={choice => {
          const next = new Map(choices)
          setBatch(new Set())
          const key = pair(partner.i, selected.i)
          if (choice === undefined) next.delete(key)
          else next.set(key, choice)
          setChoices(next)
        }} />
      <p role="status">{title(selected)}　{results[selected.i - count]}・追加予定 {added}件・保留 {held}件</p>
      <p>比較相手が複数ある場合は各組み合わせを確認してください。未回答や矛盾があると保留になります。残す相手が保存済みか追加予定になるまで、見送りも保留です。</p>
    </>)}
    {selected && <button onClick={() => { setOpen(undefined); window.scrollTo(0, 0) }}>集計に戻る</button>}
    </div>
  </div></main>
}
