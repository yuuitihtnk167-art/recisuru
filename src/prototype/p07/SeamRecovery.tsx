import { useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { ImagePreview } from './ImagePreview'
import { compareOverlap, maxManualOverlap, neutralPose, previewJoin } from './images'
import type { SeamAdjustment, Shot } from './images'

type Point = { x: number; y: number }
const radian = Math.PI / 180

function bounded(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

function details(points: Point[]) {
  const [first, second = first] = points
  const x = second.x - first.x
  const y = second.y - first.y
  return {
    center: { x: first.x + x / 2, y: first.y + y / 2 },
    distance: Math.hypot(x, y),
    angle: Math.atan2(y, x),
  }
}

function sameTransform(a: SeamAdjustment, b: SeamAdjustment) {
  return a.fraction === b.fraction && a.x === b.x && a.scale === b.scale && a.rotation === b.rotation
}

export function SeamRecovery({ previous, current, previousAdjustment, index, initial, unresolved, onApply, onRetake, onCancel }: {
  previous: Shot
  current: Shot
  previousAdjustment?: SeamAdjustment
  index: number
  initial: SeamAdjustment
  unresolved: boolean
  onApply: (adjustment: SeamAdjustment) => void
  onRetake: () => void
  onCancel?: () => void
}) {
  const [adjustment, setAdjustment] = useState(initial)
  const [history, setHistory] = useState<SeamAdjustment[]>([])
  const [mode, setMode] = useState<'adjust' | 'review'>('adjust')
  const [readZoom, setReadZoom] = useState(false)
  const fixedInitial = useRef(initial).current
  const latest = useRef(initial)
  const pointers = useRef(new Map<number, Point>())
  const baseline = useRef<{ details: ReturnType<typeof details>; adjustment: SeamAdjustment } | null>(null)
  const gestureStart = useRef<SeamAdjustment | null>(null)
  const strips = useMemo(() => compareOverlap(previous, current, previousAdjustment ?? neutralPose),
    [previous, current, previousAdjustment])
  const joined = useMemo(() => mode === 'review' ? previewJoin(current, strips, adjustment) : null,
    [mode, current, strips, adjustment])

  function update(next: SeamAdjustment) {
    const limited = {
      fraction: bounded(next.fraction, 0.10, maxManualOverlap),
      x: bounded(next.x, -0.20, 0.20),
      scale: bounded(next.scale, 0.8, 1.25),
      rotation: bounded(next.rotation, -12 * radian, 12 * radian),
    }
    latest.current = limited
    setAdjustment(limited)
  }

  function change(next: SeamAdjustment) {
    const before = latest.current
    update(next)
    if (!sameTransform(before, latest.current)) setHistory((items) => [...items, before])
  }

  function rebase() {
    baseline.current = pointers.current.size
      ? { details: details([...pointers.current.values()]), adjustment: latest.current }
      : null
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (pointers.current.size >= 2 || (event.pointerType === 'mouse' && event.button !== 0)) return
    if (!pointers.current.size) gestureStart.current = latest.current
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    rebase()
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = baseline.current
    if (!start || !pointers.current.has(event.pointerId)) return
    const target = event.currentTarget
    const bounds = target.getBoundingClientRect()
    const width = target.clientWidth
    if (!width) return
    const left = bounds.left + target.clientLeft
    const bottom = bounds.top + target.clientTop + target.clientHeight
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const next = details([...pointers.current.values()])
    const before = start.adjustment
    const factor = start.details.distance > 1 ? next.distance / start.details.distance : 1
    const delta = start.details.distance > 1 ? next.angle - start.details.angle : 0
    const scale = bounded(before.scale * factor, 0.8, 1.25)
    const angle = Math.atan2(Math.sin(delta), Math.cos(delta))
    const rotation = bounded(before.rotation + angle, -12 * radian, 12 * radian)
    const effectiveFactor = scale / before.scale
    const effectiveAngle = rotation - before.rotation
    const shared = strips.sharedHeight * width / strips.fixed.width
    const anchorX = left + width * (0.5 + before.x)
    const anchorY = bottom - shared * before.fraction
    const dx = start.details.center.x - anchorX
    const dy = start.details.center.y - anchorY
    const transformedX = (dx * Math.cos(effectiveAngle) - dy * Math.sin(effectiveAngle)) * effectiveFactor
    const transformedY = (dx * Math.sin(effectiveAngle) + dy * Math.cos(effectiveAngle)) * effectiveFactor
    update({
      x: (next.center.x - transformedX - left) / width - 0.5,
      fraction: (bottom - next.center.y + transformedY) / shared,
      scale,
      rotation,
    })
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (!pointers.current.delete(event.pointerId)) return
    if (cancelled && gestureStart.current) {
      update(gestureStart.current)
      pointers.current.clear()
    }
    rebase()
    if (pointers.current.size) return
    const before = gestureStart.current
    gestureStart.current = null
    if (before && !sameTransform(before, latest.current)) setHistory((items) => [...items, before])
  }

  return (
    <fieldset className="p07-settings p07-recovery">
      <legend>区間 {index + 1} と {index + 2} の継ぎ目</legend>
      {unresolved && <p role="alert">重なりを確認できませんでした。</p>}
      {joined ? (
        <>
          <p>区間 {index + 1} と {index + 2} の継ぎ目に、欠けや重複がないか確認します。</p>
          <div className={readZoom ? 'p07-joined-preview p07-joined-preview--zoom' : 'p07-joined-preview'}>
            <ImagePreview canvas={joined} label="継ぎ目の合成プレビュー" />
          </div>
          <div className="p07-actions">
            <button type="button" aria-pressed={readZoom} onClick={() => setReadZoom(!readZoom)}>閲覧用に拡大</button>
            <button type="button" onClick={() => setMode('adjust')}>調整に戻る</button>
            <button className="p07-primary" type="button" onClick={() => onApply(adjustment)}>欠け・重複なしで確定</button>
          </div>
        </>
      ) : (
        <>
          <p>半透明の画像を動かして、同じ文字の行を重ねます。2 本指で拡大・縮小と回転ができます。</p>
          <div className="p07-seam-overlay" role="group" aria-label="継ぎ目の重ね合わせ"
            onPointerDown={start} onPointerMove={move}
            onPointerUp={(event) => finish(event)}
            onPointerCancel={(event) => finish(event, true)}
            onLostPointerCapture={(event) => finish(event, true)}>
            <ImagePreview canvas={strips.fixed} label="前の区間の下端" />
            <div className="p07-seam-moving" style={{
              top: `${100 * (1 - strips.sharedHeight * adjustment.fraction / strips.fixed.height)}%`,
              transform: `translateX(${adjustment.x * 100}%) rotate(${adjustment.rotation}rad) scale(${adjustment.scale})`,
            }}>
              <ImagePreview canvas={strips.moving} label="次の区間の上端" />
            </div>
          </div>
          <div className="p07-actions">
            <button type="button" disabled={history.length === 0} onClick={() => {
              const last = history.at(-1)
              if (last) {
                update(last)
                setHistory(history.slice(0, -1))
              }
            }}>取り消し</button>
            <button type="button" disabled={sameTransform(adjustment, fixedInitial)}
              onClick={() => change(fixedInitial)}>初期状態に戻す</button>
            <button className="p07-primary" type="button" onClick={() => setMode('review')}>継ぎ目をプレビュー</button>
          </div>
          <details>
            <summary>ボタンで微調整</summary>
            <div className="p07-actions">
              <button type="button" onClick={() => change({ ...adjustment, fraction: adjustment.fraction + 0.01 })}>上へ</button>
              <button type="button" onClick={() => change({ ...adjustment, fraction: adjustment.fraction - 0.01 })}>下へ</button>
              <button type="button" onClick={() => change({ ...adjustment, x: adjustment.x - 0.01 })}>左へ</button>
              <button type="button" onClick={() => change({ ...adjustment, x: adjustment.x + 0.01 })}>右へ</button>
              <button type="button" onClick={() => change({ ...adjustment, scale: adjustment.scale + 0.01 })}>拡大</button>
              <button type="button" onClick={() => change({ ...adjustment, scale: adjustment.scale - 0.01 })}>縮小</button>
              <button type="button" onClick={() => change({ ...adjustment, rotation: adjustment.rotation - radian })}>左回転</button>
              <button type="button" onClick={() => change({ ...adjustment, rotation: adjustment.rotation + radian })}>右回転</button>
            </div>
          </details>
        </>
      )}
      <div className="p07-actions">
        <button type="button" onClick={onRetake}>共通の行がないので区間 {index + 2} を撮り直す</button>
        {onCancel && <button type="button" onClick={onCancel}>キャンセル</button>}
      </div>
    </fieldset>
  )
}
