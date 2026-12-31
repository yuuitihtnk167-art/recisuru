import { layer, leaveLayer, useLocalBack } from '../app/navigation'
import { useEffect, useState } from 'react'
import type { CheckedPart } from './inspect'
import type { Receipt } from '../receipts/storage'

export function Photo({ blob, label }: { blob: Blob; label: string }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  if (failed && !label) return <span>画像なし</span>
  if (failed) return <p role="alert">画像を開けません。ZIPを選び直してください。</p>
  return src ? <img loading={label ? 'eager' : 'lazy'} src={src} alt={label} onError={() => setFailed(true)} /> : null
}

export function Detail({ data, receipt: r, archive = false }: { archive?: boolean; data: CheckedPart['data']; receipt: Receipt }) {
  const current = data.versions.find(v => v.imageVersionId === r.currentImageVersionId)!
  const prior = data.versions.find(v => v.imageVersionId === r.previousImageVersionId)
  const pages = [
    ...current.displayAssetIds.map(id => ({ id, kind: '仕上がり' })),
    ...r.originalAssetIds.map(id => ({ id, kind: '原本' })),
    ...(prior?.displayAssetIds ?? []).map(id => ({ id, kind: '直前の仕上がり' })),
  ]
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState(false)
  useLocalBack(!archive && zoom, () => setZoom(false), 1)
  function toggleZoom() {
    if (!archive) return setZoom(!zoom)
    if (zoom) return leaveLayer()
    layer('zoom', () => setZoom(false))
    setZoom(true)
  }
  const page = pages[index]
  const asset = data.assets.find(a => a.assetId === page.id)!
  return <div className="preview-detail">
    <p>カテゴリー　{data.categories.find(c => c.categoryId === r.categoryId)?.name ?? '未分類'}</p>
    {(!archive || r.memo) && <p>メモ　{r.memo || 'なし'}</p>}
    {!archive && <p>更新　{new Date(r.updatedAt).toLocaleString('ja-JP')}</p>}
    <label>画像を切り替え
      <select value={index} onChange={e => setIndex(Number(e.target.value))}>
        {pages.map(({ kind }, i) => <option key={i} value={i}>{i + 1} / {pages.length}　{kind}</option>)}
      </select>
    </label>
    <button aria-pressed={zoom} onClick={toggleZoom}>{zoom ? '幅に合わせる' : '画像を拡大'}</button>
    <div key={index} className={zoom ? 'photo-zoom' : ''} tabIndex={zoom ? 0 : undefined}>
      <Photo key={index} blob={asset.blob} label={page.kind + 'のプレビュー'} />
    </div>
    {archive && <p>更新　{new Date(r.updatedAt).toLocaleString('ja-JP')}</p>}
  </div>
}
