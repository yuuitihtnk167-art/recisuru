import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { AssetPreview } from './AssetPreview'
import { makeSample } from './sampleReceipt'
import type { SampleLength } from './sampleReceipt'
import { getReceipt, listReceipts, ReceiptConflict, ReceiptListChanged, ReceiptStorageAccessError, saveReceipt, updateReceipt } from './storage'
import type { Receipt, ReceiptDraft, ReceiptFields, ReceiptPage, SortOrder } from './storage'
import './receipts.css'

type Detail = NonNullable<Awaited<ReturnType<typeof getReceipt>>>
const blank: ReceiptFields = { merchant: null, purchaseDate: null, totalYen: null, memo: null }
const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' })
const receiptTitle = (receipt: Receipt) => receipt.merchant ?? '店舗名未入力'
const amount = (receipt: Receipt) => receipt.totalYen === null ? '金額未入力' : yen.format(receipt.totalYen)
const detailId = () => new URLSearchParams(window.location.search).get('receipt')
const readError = (reason: unknown, fallback: string) => reason instanceof ReceiptStorageAccessError ? reason.message : fallback

function formFields(form: HTMLFormElement): ReceiptFields {
  const data = new FormData(form)
  const total = String(data.get('totalYen') ?? '').trim()
  if (total && (!/^-?\d+$/.test(total) || !Number.isSafeInteger(Number(total)))) {
    throw new Error('金額は円単位の整数で入力してください。')
  }
  const optional = (name: string) => String(data.get(name) ?? '').trim() || null
  return { purchaseDate: optional('purchaseDate'), merchant: optional('merchant'), totalYen: total ? Number(total) : null, memo: optional('memo') }
}

function ReceiptInfo({ receipt, category }: { receipt: Receipt; category?: string }) {
  return <dl className="receipt-info">
    <dt>購入日</dt><dd>{receipt.purchaseDate ?? '購入日未入力'}</dd>
    <dt>店舗名</dt><dd>{receiptTitle(receipt)}</dd>
    <dt>金額</dt><dd>{amount(receipt)}</dd>
    <dt>分類</dt><dd>{category ?? '未分類'}</dd>
    {receipt.memo && <><dt>メモ</dt><dd>{receipt.memo}</dd></>}
  </dl>
}

function ReceiptForm({ detail, onDone, onCancel }: { detail?: Detail; onDone: (id: string) => void; onCancel: () => void }) {
  const initial = detail?.receipt ?? blank
  const [length, setLength] = useState<SampleLength>('short')
  const [editingBase, setEditingBase] = useState(detail?.receipt)
  const [latest, setLatest] = useState<Detail>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const draft = useRef<{ length: SampleLength; value: ReceiptDraft } | undefined>(undefined)
  const ids = useRef<{ receiptId: string; imageVersionId: string } | undefined>(undefined)
  const saving = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current || conflict) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const fields = formFields(event.currentTarget)
      if (editingBase) {
        onDone((await updateReceipt(editingBase, fields)).receiptId)
      } else {
        const prior = draft.current
        if (!ids.current) ids.current = { receiptId: crypto.randomUUID(), imageVersionId: crypto.randomUUID() }
        if (prior && prior.length !== length) ids.current.imageVersionId = crypto.randomUUID()
        const value = prior?.length === length ? prior.value : await makeSample(ids.current, length, fields)
        draft.current = { length, value }
        onDone((await saveReceipt({ ...value, fields })).receiptId)
      }
    } catch (reason) {
      if (reason instanceof ReceiptConflict) {
        setLatest(undefined)
        setConflict(true)
        setError(reason.message)
      } else {
        setError(reason instanceof DOMException ? '保存できませんでした。入力を保持しています。端末の空き容量を確認して再試行できます。'
          : reason instanceof Error ? reason.message : '保存できませんでした。もう一度お試しください。')
      }
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <section className="receipt-panel">
    <h2>{detail ? '管理情報を編集' : 'サンプルを登録'}</h2>
    <form className="receipt-form" onSubmit={submit}>
      {!detail && <label>レシートの長さ<select value={length} onChange={(event) => setLength(event.target.value as SampleLength)} disabled={busy}>
        <option value="short">短尺</option><option value="long">長尺</option>
      </select></label>}
      <label>購入日<input type="date" name="purchaseDate" defaultValue={initial.purchaseDate ?? ''} readOnly={busy} /></label>
      <label>店舗名<input name="merchant" defaultValue={initial.merchant ?? ''} readOnly={busy} /></label>
      <label>金額（円）<input name="totalYen" inputMode="numeric" defaultValue={initial.totalYen ?? ''} readOnly={busy} /></label>
      <label>メモ<textarea name="memo" rows={3} defaultValue={initial.memo ?? ''} readOnly={busy} /></label>
      {error && <p role="alert">{error}</p>}
      {conflict && editingBase && <div>
        {!latest ? <button type="button" onClick={() => {
          void getReceipt(editingBase.receiptId).then((found) => {
            if (found) setLatest(found)
            else setError('最新のレシートが見つかりません。')
          }).catch(() => setError('最新の情報を読み込めませんでした。'))
        }}>最新の内容を確認</button> : <>
          <h3>保存済みの最新情報</h3>
          <ReceiptInfo receipt={latest.receipt} category={latest.category} />
          <button type="button" onClick={() => {
            setEditingBase(latest.receipt)
            setConflict(false)
            setError('')
          }}>入力を保持して編集を続ける</button>
        </>}
      </div>}
      <div className="receipt-actions">
        <button type="button" onClick={onCancel} disabled={busy}>戻る</button>
        <button className="receipt-primary" type="submit" disabled={busy || conflict}>{busy ? '保存しています' : '保存'}</button>
      </div>
    </form>
  </section>
}

function ReceiptDetail({ detail, onEdit }: { detail: Detail; onEdit: () => void }) {
  const { receipt, version } = detail
  const [original, setOriginal] = useState(false)
  const [position, setPosition] = useState(0)
  const [scale, setScale] = useState(1)
  const originals = receipt.originalAssetIds
  const display = version?.displayAssetIds ?? []
  return <>
    <h2>{receiptTitle(receipt)}</h2>
    <ReceiptInfo receipt={receipt} category={detail.category} />
    <div className="receipt-actions">
      <button type="button" onClick={onEdit}>管理情報を編集</button>
      <a className="receipt-entry-action" href={`?view=edit&receipt=${encodeURIComponent(receipt.receiptId)}`}>画像を編集</a>
      <button type="button" aria-pressed={!original} onClick={() => { setOriginal(false); setScale(1) }}>閲覧用画像</button>
      <button type="button" aria-pressed={original} onClick={() => { setOriginal(true); setScale(1) }}>原本</button>
    </div>
    {original && originals.length > 1 && <label className="receipt-sort">原本の区間<select value={position}
      onChange={(event) => { setPosition(Number(event.target.value)); setScale(1) }}>
      {originals.map((id, index) => <option key={id} value={index}>区間 {index + 1}</option>)}
    </select></label>}
    <div className="receipt-actions" aria-label="閲覧の拡大・縮小">
      <button type="button" onClick={() => setScale(Math.max(1, scale - 0.5))} disabled={scale === 1}>縮小</button>
      <button type="button" onClick={() => setScale(1)} disabled={scale === 1}>幅に合わせる</button>
      <button type="button" onClick={() => setScale(Math.min(3, scale + 0.5))} disabled={scale === 3}>拡大</button>
    </div>
    <div className="receipt-viewer" onDoubleClick={() => setScale(scale === 1 ? 2 : 1)}>
      <div style={{ width: `${scale * 100}%` }}>
        {original ? <AssetPreview key={originals[position]} receipt={receipt} assetId={originals[position] ?? null} label={`原本 ${position + 1}`} />
          : display.length ? display.map((assetId, index) => <AssetPreview key={assetId} receipt={receipt} assetId={assetId}
            label={display.length > 1 ? `閲覧用レシート ${index + 1}` : '閲覧用レシート'}
            reserve={display.length > 1 ? version?.displayDimensions?.[index] : undefined} />)
            : <p role="status">閲覧用画像が見つかりません。原本を開けます。</p>}
      </div>
    </div>
  </>
}

export function ReceiptLibrary() {
  const [id, setId] = useState(detailId)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(false)
  const [version, setVersion] = useState(0)
  const [order, setOrder] = useState<SortOrder>('newest')
  const [page, setPage] = useState<ReceiptPage>()
  const [detail, setDetail] = useState<Detail>()
  const [listError, setListError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [missing, setMissing] = useState(false)
  const [loadingNext, setLoadingNext] = useState(false)
  const listScroll = useRef(0)
  const selected = detail?.receipt.receiptId === id ? detail : undefined
  const error = id ? detailError : listError

  function open(next: string | null) {
    if (!id && !creating) listScroll.current = window.scrollY
    const url = new URL(window.location.href)
    if (next) url.searchParams.set('receipt', next)
    else url.searchParams.delete('receipt')
    if (url.href !== window.location.href) history.pushState(null, '', url)
    setId(next)
    setCreating(false)
    setEditing(false)
  }

  useEffect(() => {
    function pop() { setId(detailId()); setCreating(false); setEditing(false) }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])

  useEffect(() => {
    let active = true
    setDetailError('')
    if (id) {
      setDetail(undefined)
      setMissing(false)
      void getReceipt(id).then((value) => {
        if (active) { setDetail(value); setMissing(!value) }
      }).catch((reason) => { if (active) setDetailError(readError(reason, 'レシートを読み込めませんでした。')) })
    }
    return () => { active = false }
  }, [id, version])

  useEffect(() => {
    let active = true
    setPage(undefined)
    setListError('')
    void listReceipts(order).then((value) => { if (active) setPage(value) })
      .catch((reason) => { if (active) setListError(readError(reason, '一覧を読み込めませんでした。')) })
    return () => { active = false }
  }, [order, version])

  useLayoutEffect(() => {
    if (!id && !creating && page) window.scrollTo(0, listScroll.current)
    if (id || creating) window.scrollTo(0, 0)
  }, [id, creating, Boolean(page)])

  async function more() {
    if (!page?.next || loadingNext) return
    setLoadingNext(true)
    try {
      const next = await listReceipts(order, page.next)
      setPage((current) => current === page ? { entries: [...page.entries, ...next.entries], next: next.next } : current)
    } catch (reason) {
      if (reason instanceof ReceiptListChanged) setVersion((value) => value + 1)
      else setListError(readError(reason, '次のレシートを読み込めませんでした。'))
    } finally { setLoadingNext(false) }
  }

  return <main className="receipt-library">
    <header className="receipt-header"><h1>{id ? 'レシート詳細' : 'レシート一覧'}</h1>
      {id ? <button type="button" onClick={() => open(null)}>一覧に戻る</button> : <a href="./">ホーム</a>}
    </header>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setVersion((value) => value + 1)}>再読み込み</button></div>}
    {creating || (editing && selected) ? <ReceiptForm key={editing ? id : 'new'} detail={editing ? selected : undefined} onCancel={() => {
      setCreating(false)
      setEditing(false)
    }} onDone={(saved) => { open(saved); setVersion((value) => value + 1) }} /> : id ? (
      selected ? <ReceiptDetail key={id} detail={selected} onEdit={() => setEditing(true)} />
        : missing ? <p role="status">レシートが見つかりません。</p> : !error && <p role="status">読み込み中</p>
    ) : (
      <>
        <div className="receipt-actions receipt-list-controls">
          <a className="receipt-entry-action" href="?view=capture">レシートを撮影</a>
          <a className="receipt-entry-action" href="?view=import">画像を取り込む</a>
          <button className="receipt-primary" type="button" onClick={() => { listScroll.current = window.scrollY; setCreating(true) }}>サンプルを登録</button>
          <label className="receipt-sort">並び順<select value={order} disabled={loadingNext}
            onChange={(event) => { listScroll.current = 0; setOrder(event.target.value as SortOrder) }}>
            <option value="newest">購入日の新しい順</option><option value="oldest">購入日の古い順</option>
          </select></label>
        </div>
        {!page ? !error && <p role="status">読み込み中</p> : page.entries.length === 0 ? <p>レシートはまだありません。</p> : (
          <ul className="receipt-list">
            {page.entries.map((receipt) => <li key={receipt.receiptId}>
              <button className="receipt-card" type="button" onClick={() => open(receipt.receiptId)}>
                <AssetPreview key={receipt.thumbnailAssetId} receipt={receipt} assetId={receipt.thumbnailAssetId} label="" thumbnail />
                <span><strong>{receiptTitle(receipt)}</strong><span>{amount(receipt)}</span>
                  <small>{receipt.purchaseDate ?? '購入日未入力'} · 未分類{receipt.originalAssetIds.length > 1 ? ' · 長尺' : ''}</small></span>
              </button>
            </li>)}
          </ul>
        )}
        {page?.next && <button type="button" onClick={() => void more()} disabled={loadingNext}>{loadingNext ? '読み込み中' : 'さらに表示'}</button>}
      </>
    )}
  </main>
}
