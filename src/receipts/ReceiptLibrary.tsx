import { back, editWithInfo, savedReceiptEdit, receiptListEntry, layer, leaveLayer, navigate, savedDetail, useProtection, useRoute } from '../app/navigation'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { AssetPreview } from './AssetPreview'
import { makeSample } from './sampleReceipt'
import type { SampleLength } from './sampleReceipt'
import { changeTrash, getReceipt, isPageCurrent, listReceipts, ReceiptConflict, ReceiptListChanged,
  ReceiptStorageAccessError, saveReceipt, updateReceipt, validated, type TrashAction } from './storage'
import type { Receipt, ReceiptDraft, ReceiptFields, ReceiptPage, SortOrder } from './storage'
import './receipts.css'

type Detail = NonNullable<Awaited<ReturnType<typeof getReceipt>>>
const blank: ReceiptFields = { merchant: null, purchaseDate: null, totalYen: null, memo: null }
const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' })
const receiptTitle = (receipt: Receipt) => receipt.merchant ?? '店舗名未入力'
const amount = (receipt: Receipt) => receipt.totalYen === null ? '金額未入力' : yen.format(receipt.totalYen)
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
    {receipt.trashedAt && <><dt>削除日時</dt><dd>{new Date(receipt.trashedAt).toLocaleString('ja-JP')}</dd></>}
    {receipt.memo && <><dt>メモ</dt><dd>{receipt.memo}</dd></>}
  </dl>
}

function differs(fields: ReceiptFields, base: Receipt) {
  return fields.totalYen !== base.totalYen || fields.merchant !== base.merchant
    || fields.memo !== base.memo || fields.purchaseDate !== base.purchaseDate
}

type OnTrash = (action: TrashAction) => void

function ReceiptForm({ detail, onTrash, onDone, onCancel }: { detail?: Detail; onTrash?: OnTrash; onDone: (id: string) => void; onCancel: () => void }) {
  const { info } = useRoute()
  const form = useRef<HTMLFormElement>(null)
  const initial = info?.fields ?? detail?.receipt ?? blank
  const [length, setLength] = useState<SampleLength>('short')
  const [editingBase, setEditingBase] = useState(info?.base ?? detail?.receipt)
  const [latest, setLatest] = useState<Detail>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const draft = useRef<{ length: SampleLength; value: ReceiptDraft } | undefined>(undefined)
  const ids = useRef<{ receiptId: string; imageVersionId: string } | undefined>(undefined)
  const saving = useRef(false)
  const [changed, setChanged] = useState(Boolean(info))
  useProtection(changed, busy)

  // Keep the focused field above the fixed controls when the keyboard opens.
  useLayoutEffect(() => {
    if (!detail) return
    const reveal = () => {
      const field = document.activeElement
      if (field && form.current?.contains(field)) field.scrollIntoView({ block: 'nearest' })
    }
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [detail])

  function checkChanges(element: HTMLFormElement, base = editingBase) {
    try { setChanged(!base || !element.checkValidity() || differs(formFields(element), base)) }
    catch { setChanged(true) }
  }

  function editImage() {
    if (!editingBase || !form.current?.reportValidity() || busy || conflict) return
    try {
      const fields = validated(formFields(form.current))
      editWithInfo(editingBase, differs(fields, editingBase) ? fields : undefined)
    } catch (e) {
      setError(e instanceof Error ? e.message : '入力を確認してください。')
    }
  }
  useLayoutEffect(() => {
    if (error) form.current?.querySelector('[role=alert]')?.scrollIntoView({ block: 'nearest' })
  }, [error])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current || conflict || (editingBase && !changed)) return
    saving.current = true
    setBusy(true)
    setError('')
    let savedId: string
    try {
      const fields = formFields(event.currentTarget)
      if (editingBase) {
        savedId = (await updateReceipt(editingBase, fields)).receiptId
      } else {
        const prior = draft.current
        if (!ids.current) ids.current = { receiptId: crypto.randomUUID(), imageVersionId: crypto.randomUUID() }
        if (prior && prior.length !== length) ids.current.imageVersionId = crypto.randomUUID()
        const value = prior?.length === length ? prior.value : await makeSample(ids.current, length, fields)
        draft.current = { length, value }
        savedId = (await saveReceipt({ ...value, fields })).receiptId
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
      saving.current = false
      setBusy(false)
      return
    }
    onDone(savedId)
  }

  return <>
    <section className={detail ? 'receipt-content' : 'receipt-panel'}>
      <h2>{detail ? 'レシート情報' : 'サンプルを登録'}</h2>
      <form ref={form} onChange={event => checkChanges(event.currentTarget)} className="receipt-form" onSubmit={submit}>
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
              if (form.current) checkChanges(form.current, latest.receipt)
              setConflict(false)
              setError('')
            }}>入力を保持して編集を続ける</button>
          </>}
        </div>}
        {!detail && <div className="receipt-actions">
          <button type="button" onClick={onCancel} disabled={busy}>戻る</button>
          <button className="receipt-primary" type="submit" disabled={busy || conflict}>{busy ? '保存しています' : '保存'}</button>
        </div>}
      </form>
    </section>
    {detail && editingBase && onTrash && <TrashControls detail={{ ...detail, receipt: editingBase }}
      onEdit={() => form.current?.querySelector('input')?.focus()} onDone={onTrash}
      onImage={editImage} onSave={() => form.current?.requestSubmit()} changed={changed}
      locked={busy || conflict} />}
  </>
}

function TrashControls({ detail, onEdit, onDone, onImage, onSave, changed, locked }: {
  detail: Detail; onEdit: () => void; onDone: OnTrash; onImage?: () => void; onSave?: () => void
  changed?: boolean; locked?: boolean
}) {
  const { receipt } = detail
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirming, setConfirming] = useState(false)
  useLayoutEffect(() => {
    if (confirming) dialog.current?.showModal()
  }, [confirming])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useProtection(false, busy)
  const trash = Boolean(receipt.trashedAt)
  async function apply(action: TrashAction) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await changeTrash(receipt, action)
      onDone(action)
    } catch (e) {
      setError(e instanceof ReceiptConflict ? e.message : '処理できませんでした。変更を取り消しました。')
      setBusy(false)
    }
  }
  return <div className="trash-controls">
    {error && <p role="alert">{error}</p>}
    {!trash && <>
      <button aria-label="情報を編集" disabled={busy || locked} onClick={onEdit}><span className="action-word">情報</span>を<span className="action-word">編集</span></button>
      {onImage ? <button aria-label="画像を編集" disabled={busy || locked} onClick={onImage}><span className="action-word">画像</span>を<span className="action-word">編集</span></button>
        : <a aria-label="画像を編集" className="receipt-entry-action" href={busy ? undefined : `?view=edit&receipt=${encodeURIComponent(receipt.receiptId)}`}><span className="action-word">画像</span>を<span className="action-word">編集</span></a>}
      <button className="receipt-primary detail-save" disabled={!changed || busy || locked} onClick={onSave}>保存</button>
    </>}
    {trash && <button className="receipt-primary" disabled={busy} onClick={() => void apply('restore')}>元に戻す</button>}
    <button className="receipt-danger" aria-label={trash ? undefined : 'レシートを削除'} disabled={busy || locked} onClick={() => setConfirming(true)}>
      {trash ? '完全に削除' : '削除'}
    </button>
    {confirming && <dialog ref={dialog} className="receipt-panel" aria-labelledby="trash-question" onClose={() => setConfirming(false)}>
      <h2 id="trash-question">{trash ? '完全に削除しますか？' : 'ゴミ箱に移動しますか？'}</h2>
      <p>{receipt.purchaseDate ?? '購入日未入力'}　{receiptTitle(receipt)}　{amount(receipt)}</p>
      {changed && <p>保存していない入力内容は破棄されます。</p>}
      {trash ? <p className="receipt-danger">原本・仕上がり・編集履歴も削除されます。この操作は元に戻せません。</p>
        : <p>ゴミ箱から元に戻せます。ゴミ箱の中はバックアップに含まれません。</p>}
      <div className="receipt-actions">
        <button onClick={() => dialog.current?.close()}>キャンセル</button>
        <button className="receipt-danger" onClick={() => {
          dialog.current?.close()
          void apply(trash ? 'purge' : 'move')
        }}>{trash ? '完全に削除する' : 'ゴミ箱に移動'}</button>
      </div>
    </dialog>}
  </div>
}

function ReceiptDetail({ detail, onEdit, onDone }: { detail: Detail; onEdit: () => void; onDone: (action: TrashAction) => void }) {
  const { receipt, version } = detail
  const [original, setOriginal] = useState(false)
  const [position, setPosition] = useState(0)
  const [scale, updateScale] = useState(1)
  function setScale(value: number) {
    if (scale === 1 && value > 1) layer('zoom', () => updateScale(1))
    if (scale > 1 && value === 1) leaveLayer()
    updateScale(value)
  }
  const originals = receipt.originalAssetIds
  const display = version?.displayAssetIds ?? []
  return <>
    <div className="receipt-content">
      <h1>{receipt.trashedAt ? 'ゴミ箱のレシート' : 'レシート詳細'}</h1>
      <div className="receipt-summary">
        <h2>{receiptTitle(receipt)}</h2><strong>{amount(receipt)}</strong>
      </div>
      <p><time>{receipt.purchaseDate ?? '購入日未入力'}</time> · <span>{detail.category ?? '未分類'}</span></p>
      {receipt.trashedAt && <p>削除日時　{new Date(receipt.trashedAt).toLocaleString('ja-JP')}</p>}
      {receipt.memo && <p className="receipt-memo">{receipt.memo}</p>}
      <div className="receipt-actions receipt-tabs">
        <button type="button" aria-pressed={!original} onClick={() => { setOriginal(false); setScale(1) }}>仕上がり画像</button>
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
    </div>
    <TrashControls onEdit={onEdit} detail={detail} onDone={onDone} />
  </>
}

type ListPosition = { y: number; order: SortOrder; loaded: number; firstSavedId?: string; findId?: string; selected?: string }
const positions = new WeakMap<object, ListPosition>()

function listPosition(trash: boolean): ListPosition {
  const entry = receiptListEntry(trash)
  if (!entry) return { y: 0, order: 'newest', loaded: 0 }
  const position: ListPosition = positions.get(entry) ?? { y: 0, order: 'newest', loaded: 0 }
  if (entry.saved) {
    if (entry.saved.updated) position.findId = entry.saved.id
    else {
      position.order = 'saved'
      position.firstSavedId = entry.saved.id
    }
  }
  positions.set(entry, position)
  return position
}

export function ReceiptLibrary() {
  const route = useRoute()
  const params = new URLSearchParams(route.search)
  const trash = params.get('trash') === '1'
  const [notice, setNotice] = useState('')
  const id = params.get('receipt')
  const creating = !id && route.layer === 'form'
  const editing = !!id && route.layer === 'form'
  const [version, setVersion] = useState(0)
  const [position] = useState(() => listPosition(trash))
  const [restored, setRestored] = useState(route.restored)
  const [saved, setSaved] = useState(route.saved)
  const savedReceiptId = saved?.id
  // Only this visit should announce the save, never a later return from detail.
  useLayoutEffect(() => { delete route.saved; delete route.restored }, [route])
  const [order, setOrder] = useState<SortOrder>(position.order)
  const [page, setPage] = useState<ReceiptPage>()
  const [detail, setDetail] = useState<Detail>()
  const [listError, setListError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [missing, setMissing] = useState(false)
  const [loadingNext, setLoadingNext] = useState(false)

  const selected = detail?.receipt.receiptId === id ? detail : undefined
  const error = id ? detailError : listError

  const savedMessage = useRef<HTMLElement>(null)
  const showingSave = !!savedReceiptId && page?.entries.some(row => row.receiptId === savedReceiptId)
  useEffect(() => {
    if (!showingSave) return
    savedMessage.current?.scrollIntoView({ block: saved?.updated ? 'center' : 'nearest' })
    const timer = window.setTimeout(() => setSaved(undefined), 3500)
    return () => window.clearTimeout(timer)
  }, [showingSave, saved])

  function open(next: string) {
    setSaved(undefined)
    setNotice('')
    position.y = window.scrollY
    position.selected = next
    params.set('receipt', next)
    navigate('?' + params.toString())
  }

  useEffect(() => {
    let active = true
    setDetailError('')
    if (id && !notice) {
      setDetail(undefined)
      setMissing(false)
      void getReceipt(id, trash).then((value) => {
        if (active) { setDetail(value); setMissing(!value) }
      }).catch((reason) => { if (active) setDetailError(readError(reason, 'レシートを読み込めませんでした。')) })
    }
    return () => { active = false }
  }, [id, version, trash, notice])

  useEffect(() => {
    if (id || creating || !page) return
    let live = true
    const refresh = () => {
      void isPageCurrent(page).then(current => {
        if (live && !current) setVersion(value => value + 1)
      }).catch(() => { if (live) setListError('一覧を確認できませんでした。') })
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      live = false
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [id, creating, page])

  useEffect(() => {
    let active = true
    setPage(undefined)
    setListError('')
    async function load() {
      let value = await listReceipts(order, undefined, trash, position.loaded ? undefined : position.firstSavedId)
      const entries = [...value.entries]
      const target = position.findId
      let found = !target || entries.some(row => row.receiptId === target)
      while (active && value.next && (entries.length < position.loaded || !found || (restored && !entries.some(r => restored.has(r.receiptId))))) {
        value = await listReceipts(order, value.next, trash)
        entries.push(...value.entries)
        found ||= value.entries.some(row => row.receiptId === target)
      }
      if (!active) return
      if (!found) {
        setSaved(undefined)
        setNotice('保存は完了しました。更新したレシートは現在の一覧にありません。')
      }
      setPage({ ...value, entries })
    }
    void load()
      .catch((reason) => { if (active) setListError(readError(reason, '一覧を読み込めませんでした。')) })
    return () => { active = false }
  }, [order, version, trash, position])

  useLayoutEffect(() => {
    if (id || creating) { window.scrollTo(0, 0); return }
    if (!page) return
    position.firstSavedId = undefined
    position.findId = undefined
    position.loaded = page.entries.length
    window.scrollTo(0, position.y)
    const remember = () => { position.y = window.scrollY }
    window.addEventListener('scroll', remember)
    return () => window.removeEventListener('scroll', remember)
  }, [id, creating, page, position])

  async function more() {
    if (!page?.next || loadingNext) return
    setLoadingNext(true)
    try {
      const next = await listReceipts(order, page.next, trash)
      setPage((current) => current === page ? { ...next, entries: [...page.entries, ...next.entries] } : current)
    } catch (reason) {
      if (reason instanceof ReceiptListChanged) setVersion((value) => value + 1)
      else setListError(readError(reason, '次のレシートを読み込めませんでした。'))
    } finally { setLoadingNext(false) }
  }

  if (selected) {
    function onTrash(action: TrashAction) {
      setRestored(undefined)
      position.y = 0
      position.selected = undefined
      navigate(trash ? '?view=receipts&trash=1' : '?view=receipts', true)
      setVersion(value => value + 1)
      setNotice({ move: 'ゴミ箱に移動しました。', restore: '一覧に戻しました。', purge: '完全に削除しました。' }[action])
    }
    return <main className={trash ? 'receipt-library receipt-reader in-trash' : 'receipt-library receipt-reader'}>
      {editing ? <ReceiptForm key={id} detail={selected} onTrash={onTrash} onDone={savedReceiptEdit} onCancel={() => back()} />
        : <ReceiptDetail key={id} detail={selected} onEdit={() => layer('form')} onDone={onTrash} />}
    </main>
  }

  return <main className={trash ? 'receipt-library in-trash' : 'receipt-library'}>
    <header className="receipt-header"><h1>{trash ? (id ? 'ゴミ箱のレシート' : 'ゴミ箱') : id ? 'レシート詳細' : 'レシート一覧'}</h1>
      {!id && !creating && page && <strong className="receipt-count">{page.count}件</strong>}
    </header>
    {!id && restored && page && <div className="receipt-notice receipt-actions">
      <b role="status">{restored.size}件復元しました</b>
      {!restored.has(page.entries[0]?.receiptId) && <button onClick={() =>
        document.querySelector('.receipt-list .just-saved')?.scrollIntoView({ block: 'center' })}>復元したレシートを見る</button>}
    </div>}
    {!id && notice && <p className="receipt-notice" role="status">{notice}</p>}
    {error && <div role="alert"><p>{savedReceiptId && !page && "保存は完了しました。"}{error}</p><button type="button" onClick={() => setVersion((value) => value + 1)}>再読み込み</button></div>}
    {creating ? <ReceiptForm key="new" onCancel={() => back()} onDone={(saved) => {
      savedDetail('?view=receipts&receipt=' + encodeURIComponent(saved))
      setVersion((value) => value + 1) }} /> : id ? (
      missing ? <p role="status">レシートが見つかりません。</p> : !error && <p role="status">読み込み中</p>
    ) : (
      <>
        {trash ? <p className="trash-note">自動削除されません。バックアップの対象外です。</p> :
        <div className="receipt-actions receipt-list-controls">
          <a className="receipt-entry-action" href="?view=capture">レシートを撮影</a>
          <a className="receipt-entry-action" href="?view=import">画像を取り込む</a>
          <label className="receipt-sort">並び順<select value={order} disabled={loadingNext}
            onChange={(event) => { setSaved(undefined); position.findId = undefined; position.y = position.loaded = 0; position.selected = undefined; position.order = event.target.value as SortOrder; setOrder(position.order) }}>
            <option value="newest">購入日の新しい順</option><option value="oldest">購入日の古い順</option>
            <option value="saved">保存の新しい順</option>
          </select></label>
          <a className="receipt-entry-action" href="?view=receipts&trash=1">ゴミ箱{page && `（${page.trashCount}件）`}</a>
        </div>}
        {!page ? !error && <p role="status">読み込み中</p> : page.entries.length === 0 ? <p>{trash ? 'ゴミ箱は空です。' : 'レシートはまだありません。'}</p> : (
          <ul className="receipt-list">
            {page.entries.map((receipt) => <li key={receipt.receiptId} className={receipt.receiptId === savedReceiptId || restored?.has(receipt.receiptId) ? "just-saved" : undefined}>
              <button className="receipt-card" aria-current={position.selected === receipt.receiptId || undefined} type="button" onClick={() => open(receipt.receiptId)}>
                <AssetPreview key={receipt.thumbnailAssetId} receipt={receipt} assetId={receipt.thumbnailAssetId} label="" thumbnail />
                <span className="receipt-caption">
                  {restored?.has(receipt.receiptId) && <small role="status">復元済み</small>}
                  {receipt.receiptId === savedReceiptId && <small ref={savedMessage} role="status">保存しました</small>}
                  <strong>{receiptTitle(receipt)}</strong><b>{amount(receipt)}</b>
                  <small>{receipt.purchaseDate ?? '購入日未入力'} · {receipt.categoryName ?? '未分類'}{receipt.originalAssetIds.length > 1 && ' · 長尺'}</small>
                  {receipt.trashedAt && <small>削除日時　{new Date(receipt.trashedAt).toLocaleString('ja-JP')}</small>}</span><span aria-hidden="true">›</span>
              </button>
            </li>)}
          </ul>
        )}
        {page?.next && <button type="button" onClick={() => void more()} disabled={loadingNext}>{loadingNext ? '読み込み中' : 'さらに表示'}</button>}
        {!trash && <details className="sample-tools">
          <summary>試験用ツール</summary>
          <button type="button" onClick={() => { setNotice(''); position.y = window.scrollY; layer('form') }}>サンプルを登録</button>
        </details>}
      </>
    )}
  </main>
}
