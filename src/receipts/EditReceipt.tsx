import { useEffect, useMemo, useState } from 'react'
import { ReceiptEditor, hasImageInReceiptCrop, initialReceiptEdit, renderReceiptEdit, scaleReceiptEdit } from '../prototype/p07/ReceiptEditor'
import type { ReceiptEdit } from '../prototype/p07/ReceiptEditor'
import { useStraightening } from '../prototype/p07/useStraightening'
import { ImagePreview } from '../prototype/p07/ImagePreview'
import { loadSource, rotateSource } from './editSource'
import type { Detail, Source } from './editSource'
import { encodeReceiptImage, receiptThumbnail } from './receiptImages'
import { getReceipt, ReceiptConflict, reviseImage } from './storage'
import type { AssetDraft } from './storage'

export type PreparedEdit = {
  display: AssetDraft[]
  thumbnail: AssetDraft
  finish: ReceiptEdit | null
}

export function ImageAdjustment({ source, save, cancel, original, title, choose, rect, long, checkVersion }: {
  source: Source; save: (input: PreparedEdit) => Promise<string>; cancel: string
  original?: () => Promise<Source>; title: string; choose?: () => void
  rect?: ReceiptEdit['rect']; long?: boolean
  checkVersion?: () => Promise<void>
}) {
  const [base, setBase] = useState(source)
  const [turns, setTurns] = useState(0)
  const [originalEdit, setOriginalEdit] = useState<ReceiptEdit | null>(() => rect ? initialReceiptEdit(source.canvas, rect) : null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Opening a saved version must display its existing pixels. Only an explicit
  // rebuild from the original segments produces a new correction candidate.
  const straight = useStraightening(base === source ? undefined : base)
  const edit = straight.enabled ? straight.edit : originalEdit
  const setEdit = straight.enabled ? straight.saveEdit : setOriginalEdit
  const rotated = useMemo(() => rotateSource(straight.source ?? base, turns)!, [straight.source, base, turns])
  const { canvas } = rotated
  const initial = useMemo(() => initialReceiptEdit(canvas), [canvas])
  const preview = useMemo(() => edit ? renderReceiptEdit(canvas, edit) : canvas, [canvas, edit])
  const valid = !edit || hasImageInReceiptCrop(canvas, edit)

  async function reset() {
    if (!original) return
    setBusy(true)
    setError('')
    try {
      setBase(await original())
      setTurns(0)
      setOriginalEdit(null)
    } catch { setError('原本を開けませんでした。保存済みの画像は保持されています。') }
    finally { setBusy(false) }
  }

  async function commit() {
    if (!valid || busy) return
    setBusy(true)
    setError('')
    try {
      // Avoid encoding a stale edit. The write transaction checks again to
      // cover a concurrent save during the render.
      await checkVersion?.()
      const finish = edit && scaleReceiptEdit(edit, 1 / canvas.width, 1 / canvas.height)
      const display: AssetDraft[] = []
      if (rotated.renderPages) {
        for (const page of rotated.renderPages(finish)) {
          try { display.push(await encodeReceiptImage(page, 'composite')) }
          finally { page.width = page.height = 1 }
        }
      } else display.push(await encodeReceiptImage(preview, long ? 'composite' : 'corrected'))
      const id = await save({ display, thumbnail: await receiptThumbnail(preview), finish })
      window.location.replace('?view=receipts&receipt=' + encodeURIComponent(id))
    } catch (e) {
      setError(e instanceof ReceiptConflict ? e.message : '保存できませんでした。調整内容を保持しています。もう一度保存してください。')
      setBusy(false)
    }
  }

  return <main className="p07">
    <h1>{title}</h1>
    {busy ? <p role="status">画像を処理しています</p> : editing ?
      <ReceiptEditor key={String(straight.enabled)} straight={turns === 0 ? straight.control : undefined}
        saveCurrent={setEdit} diagnostics={new URLSearchParams(window.location.search).get('diagnostics') === '1'} image={canvas} initial={initial} saved={edit} autoCrop={Boolean(choose) || base !== source}
        onBack={value => { setEdit(value); setEditing(false) }} />
      : <>
        {base !== source && <p role="status">原本から作り直しました。{long ? '範囲と継ぎ目' : '範囲'}を確認してください。</p>}
        <ImagePreview canvas={preview} label="編集後のプレビュー" />
        <div className="p07-actions">
          <button type="button" onClick={() => setEditing(true)}>仕上がりを調整</button>
          <button type="button" onClick={() => {
            if (rotated.plan.height > 8192) {
              setError('横幅が大きくなるため90度回転できません。仕上がり調整で傾きを直せます。')
              return
            }
            setTurns((turns + 1) % 4)
            if (edit) {
              const { top, bottom, left, right } = edit.rect
              setEdit({ ...edit, x: -edit.y, y: edit.x,
                rect: { left: canvas.height - bottom, right: canvas.height - top, top: left, bottom: right } })
            }
          }}>右に90度回転</button>
          {original && <button type="button" onClick={() => void reset()}>原本から調整</button>}
          {choose && <button type="button" onClick={choose}>画像を選び直す</button>}
        </div>
        {!valid && <p role="alert">切り抜き枠の中に画像を戻してください。</p>}
        {error && <p role="alert">{error}</p>}
        <div className="p07-actions">
          <a href={cancel}>保存せず戻る</a>
          <button type="button" className="p07-primary" disabled={!valid} onClick={() => void commit()}>レシートを保存</button>
        </div>
      </>}
  </main>
}

export function EditReceipt({ id }: { id: string }) {
  const [data, setData] = useState<{ detail: Detail; source: Source }>()
  const [error, setError] = useState(false)
  const cancel = '?view=receipts&receipt=' + encodeURIComponent(id)
  useEffect(() => {
    let active = true
    void getReceipt(id).then(async detail => {
      if (!detail?.version) throw new Error()
      const source = await loadSource(detail, false)
      if (active) setData({ detail, source })
    }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [id])
  if (!data) return <main className="p07">{error ? <><p role="alert">画像を開けませんでした。</p>
    <a href={cancel}>詳細に戻る</a></> : <p role="status">画像を読み込んでいます</p>}</main>
  const { detail, source } = data
  const recipe = detail.version!.recipe
  return <ImageAdjustment title="画像を編集" source={source} cancel={cancel} long={detail.receipt.originalAssetIds.length > 1}
    checkVersion={async () => {
      const latest = (await getReceipt(id))?.receipt
      if (latest?.datasetId !== detail.receipt.datasetId || latest.revision !== detail.receipt.revision) {
        throw new ReceiptConflict('別のタブで変更されました。詳細に戻って最新の内容を確認してください。')
      }
    }}
    original={detail.receipt.originalAssetIds.length === 1 || recipe.kind === 'capture'
      ? () => loadSource(detail, true) : undefined}
    save={async ({ display, thumbnail, finish }) => {
      await reviseImage(detail.receipt, { display, thumbnail, imageVersionId: crypto.randomUUID(),
        recipe: recipe.kind === 'capture' ? { ...recipe, finish } : recipe })
      return id
    }} />
}
