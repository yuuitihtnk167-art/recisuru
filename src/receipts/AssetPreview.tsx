import { useEffect, useRef, useState } from 'react'
import { getAsset } from './storage'
import type { Receipt } from './storage'

export function AssetPreview({ receipt, assetId, label, thumbnail = false, reserve }: {
  receipt: Receipt
  assetId: string | null
  label: string
  thumbnail?: boolean
  reserve?: { width: number; height: number }
}) {
  const host = useRef<HTMLDivElement>(null)
  const [nearby, setNearby] = useState(!thumbnail && !reserve)
  const [image, setImage] = useState<{ url: string; width: number; height: number }>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (nearby || !host.current) return
    if (typeof IntersectionObserver === 'undefined') {
      setNearby(true)
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer.disconnect()
        setNearby(true)
      }
    }, { rootMargin: '160px' })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [nearby])

  useEffect(() => {
    if (!nearby || !assetId) return
    let active = true
    let url: string | undefined
    setError(false)
    setImage(undefined)
    void getAsset(receipt, assetId).then((asset) => {
      if (!active) return
      if (!asset) {
        setError(true)
        return
      }
      url = URL.createObjectURL(asset.blob)
      setImage({ url, width: asset.width, height: asset.height })
    }).catch(() => { if (active) setError(true) })
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [receipt, assetId, nearby, attempt])

  return (
    <div ref={host} className={thumbnail ? 'receipt-thumbnail' : 'receipt-asset'}
      style={reserve && (!image || error) ? { aspectRatio: `${reserve.width} / ${reserve.height}` } : undefined}>
      {error || !assetId ? (
        thumbnail ? <span aria-hidden="true">画像なし</span> : <>
          <p role="status">画像を読み込めません。</p>
          {assetId && <button type="button" onClick={() => setAttempt((value) => value + 1)}>画像を再読み込み</button>}
        </>
      ) : image ? <img src={image.url} width={image.width} height={image.height} alt={label} decoding="async"
        onError={() => setError(true)} /> : !thumbnail && <p role="status">画像を読み込み中</p>}
    </div>
  )
}
