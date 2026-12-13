import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ImagePreview } from './ImagePreview'
import { compareOverlap, maxManualOverlap, minManualOverlap, neutralPose, previewJoin } from './images'
import type { SeamAdjustment, Shot } from './images'

type Point = { x: number; y: number }
const radian = Math.PI / 180
const minimumScale = 0.5
const maximumScale = 2
const minRotationRadius = 12
const tools = [
  { id: 'vertical', label: '上下移動', short: '上下', hint: '画像を上下にドラッグします。',
    icon: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4' },
  { id: 'horizontal', label: '左右移動', short: '左右', hint: '画像を左右にドラッグします。',
    icon: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4' },
  { id: 'scale', label: '拡大・縮小', short: '拡縮', hint: '2本指で広げるか、つまみます。十字が拡大・縮小の基準点です。',
    icon: 'M13 3h8v8M21 3l-6 6M11 21H3v-8M3 21l6-6' },
  { id: 'rotation', label: '回転', short: '回転', hint: '十字の周りを1本指で円弧を描くように動かします。',
    icon: 'M20 12a8 8 0 1 1-3-6.2L21 9m0-6v6h-6' },
] as const
type AdjustmentTool = typeof tools[number]['id']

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
  }
}

function sameTransform(a: SeamAdjustment, b: SeamAdjustment) {
  return a.fraction === b.fraction && a.x === b.x && a.scale === b.scale && a.rotation === b.rotation
}

export function SeamRecovery({ previous, current, previousAdjustment, index, initial, unresolved, alignmentChanged, paperCheck, onKeep, onUndo, onReset, onRetake, onClose }: {
  previous: Shot
  current: Shot
  previousAdjustment?: SeamAdjustment
  index: number
  initial: SeamAdjustment
  unresolved: boolean
  alignmentChanged: boolean
  paperCheck: boolean
  onKeep: (adjustment: SeamAdjustment) => void
  onUndo?: () => void
  onReset?: () => void
  onRetake: () => void
  onClose: () => void
}) {
  const strips = useMemo(() => compareOverlap(previous, current, previousAdjustment ?? neutralPose),
    [previous, current, previousAdjustment])
  const fixedInitial = useRef(initial).current
  const [draft, setDraft] = useState<SeamAdjustment | null>(null)
  const adjustment = draft ?? initial
  const [mode, setMode] = useState<'adjust' | 'review'>('adjust')
  const [tool, setTool] = useState<AdjustmentTool>('vertical')
  const [readZoom, setReadZoom] = useState(false)
  const latest = useRef(fixedInitial)
  const pivotMarker = useRef<HTMLSpanElement>(null)
  const lastRotationAngle = useRef<number | null>(null)
  const pointers = useRef(new Map<number, Point>())
  const baseline = useRef<{ details: ReturnType<typeof details>; adjustment: SeamAdjustment } | null>(null)
  const gestureStart = useRef<SeamAdjustment | null>(null)
  useLayoutEffect(() => { latest.current = adjustment }, [adjustment])
  const joined = useMemo(() => mode === 'review' ? previewJoin(current, strips, adjustment) : null,
    [mode, current, strips, adjustment])
  const currentTool = tools.find(({ id }) => id === tool)!
  const movingTop = strips.fixed.height - strips.sharedHeight * adjustment.fraction
  const pivot = (adjustment.pivot ?? 0) * strips.currentHeight

  function update(next: SeamAdjustment) {
    const limited: SeamAdjustment = {
      ...next,
      pivot: fixedInitial.pivot,
      fraction: bounded(next.fraction, minManualOverlap, maxManualOverlap),
      x: bounded(next.x, Math.min(-0.20, fixedInitial.x), Math.max(0.20, fixedInitial.x)),
      scale: bounded(next.scale, Math.min(minimumScale, fixedInitial.scale), Math.max(maximumScale, fixedInitial.scale)),
      rotation: bounded(next.rotation, Math.min(-12 * radian, fixedInitial.rotation), Math.max(12 * radian, fixedInitial.rotation)),
    }
    latest.current = limited
    setDraft(limited)
  }

  function change(next: SeamAdjustment) {
    const before = latest.current
    update(next)
    if (!sameTransform(before, latest.current)) onKeep(latest.current)
    setDraft(null)
  }

  function rebase() {
    baseline.current = pointers.current.size
      ? { details: details([...pointers.current.values()]), adjustment: latest.current }
      : null
  }

  function angleAt({ x, y }: Point) {
    const bounds = pivotMarker.current?.getBoundingClientRect()
    if (!bounds) return null
    const dx = x - (bounds.left + bounds.width / 2)
    const dy = y - (bounds.top + bounds.height / 2)
    // Near the center, small finger movements can produce large angle changes.
    return Math.hypot(dx, dy) < minRotationRadius ? null : Math.atan2(dy, dx)
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    const maxPointers = tool === 'rotation' ? 1 : 2
    if (pointers.current.size >= maxPointers || (event.pointerType === 'mouse' && event.button !== 0)) return
    if (!pointers.current.size) gestureStart.current = latest.current
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = { x: event.clientX, y: event.clientY }
    pointers.current.set(event.pointerId, point)
    if (tool === 'rotation') lastRotationAngle.current = angleAt(point)
    rebase()
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = baseline.current
    if (!start || !pointers.current.has(event.pointerId)) return
    const width = event.currentTarget.clientWidth
    if (!width) return
    const point = { x: event.clientX, y: event.clientY }
    pointers.current.set(event.pointerId, point)
    if (tool === 'rotation') {
      const previousAngle = lastRotationAngle.current
      const angle = angleAt(point)
      lastRotationAngle.current = angle
      if (previousAngle === null || angle === null) return
      const delta = angle - previousAngle
      update({ ...latest.current, rotation: latest.current.rotation + Math.atan2(Math.sin(delta), Math.cos(delta)) })
      return
    }
    const next = details([...pointers.current.values()])
    const before = start.adjustment
    switch (tool) {
      case 'vertical': {
        const shared = strips.sharedHeight * width / strips.fixed.width
        update({ ...before, fraction: before.fraction - (next.center.y - start.details.center.y) / shared })
        break
      }
      case 'horizontal':
        update({ ...before, x: before.x + (next.center.x - start.details.center.x) / width })
        break
      case 'scale':
        if (start.details.distance > 1) update({ ...before, scale: before.scale * next.distance / start.details.distance })
        break
    }
  }

  function finishGesture(cancelled = false) {
    const before = gestureStart.current
    gestureStart.current = null
    lastRotationAngle.current = null
    if (!cancelled && before && !sameTransform(before, latest.current)) onKeep(latest.current)
    setDraft(null)
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (!pointers.current.delete(event.pointerId)) return
    if (cancelled) pointers.current.clear()
    rebase()
    if (pointers.current.size) return
    finishGesture(cancelled)
  }

  function selectTool(next: AdjustmentTool) {
    if (tool === next) return
    pointers.current.clear()
    rebase()
    finishGesture()
    setTool(next)
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    const before = latest.current
    const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    if (tool === 'vertical' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      change({ ...before, fraction: before.fraction - step * 0.005 })
    } else if (tool === 'horizontal' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      change({ ...before, x: before.x + step * 0.005 })
    } else if (tool === 'scale' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      change({ ...before, scale: before.scale - step * 0.01 })
    } else if (tool === 'rotation' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      change({ ...before, rotation: before.rotation + step * radian / 2 })
    } else {
      return
    }
    event.preventDefault()
  }

  return (
    <fieldset className="p07-settings p07-recovery">
      <legend>区間 {index + 1} と {index + 2} の継ぎ目</legend>
      {unresolved && <p role="alert">{alignmentChanged ? '前の画像の調整後に重なりが変わりました。この継ぎ目を確認してください。'
        : paperCheck ? '紙端や傾きが不確かな区間があります。継ぎ目と文字を確認してください。'
        : '重なりを確認できませんでした。'}</p>}
      {joined ? (
        <>
          <p>区間 {index + 1} と {index + 2} の継ぎ目に、欠けや重複がないか確認します。</p>
          <div className={readZoom ? 'p07-joined-preview p07-joined-preview--zoom' : 'p07-joined-preview'}>
            <ImagePreview canvas={joined} label="継ぎ目の合成プレビュー" />
          </div>
          <div className="p07-actions">
            <button type="button" aria-pressed={readZoom} onClick={() => setReadZoom(!readZoom)}>閲覧用に拡大</button>
            <button type="button" onClick={() => setMode('adjust')}>調整に戻る</button>
          </div>
        </>
      ) : (
        <>
          <p id="p07-seam-instruction">{currentTool.hint}</p>
          <div className="p07-seam-overlay" role="group" aria-label="継ぎ目の重ね合わせ"
            aria-describedby="p07-seam-instruction" tabIndex={0} onKeyDown={keyboard}
            onPointerDown={start} onPointerMove={move}
            onPointerUp={(event) => finish(event)}
            onPointerCancel={(event) => finish(event, true)}
            onLostPointerCapture={(event) => finish(event, true)}>
            <ImagePreview canvas={strips.fixed} label="前の区間の下端" />
            <div className="p07-seam-moving" style={{
              top: `${100 * movingTop / strips.fixed.height}%`,
              left: `${50 * (1 - strips.moving.width / strips.fixed.width)}%`,
              width: `${100 * strips.moving.width / strips.fixed.width}%`,
              transform: `translateX(${adjustment.x * 100 * strips.fixed.width / strips.moving.width}%) rotate(${adjustment.rotation}rad) scale(${adjustment.scale})`,
              transformOrigin: `50% ${100 * pivot / strips.moving.height}%`,
            }}>
              <ImagePreview canvas={strips.moving} label="次の区間の上端" />
            </div>
            {(tool === 'scale' || tool === 'rotation') && (
              <span ref={pivotMarker} className="p07-seam-pivot" aria-hidden="true" style={{
                left: `${100 * (0.5 + adjustment.x)}%`,
                top: `${100 * (movingTop + pivot) / strips.fixed.height}%`,
              }} />
            )}
          </div>
          <div className="p07-seam-tools" role="group" aria-label="継ぎ目の操作モード">
            {tools.map(({ id, label, short, icon }) => (
              <button key={id} type="button" aria-label={label} aria-pressed={tool === id} onClick={() => selectTool(id)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
                  strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
                <span>{short}</span>
              </button>
            ))}
          </div>
          <div className="p07-actions">
            <button type="button" disabled={!onUndo} onClick={onUndo}>取り消し</button>
            <button type="button" disabled={!onReset} onClick={onReset}>初期状態に戻す</button>
            <button className="p07-primary" type="button" onClick={() => setMode('review')}>継ぎ目をプレビュー</button>
          </div>
        </>
      )}
      <div className="p07-actions">
        <button type="button" onClick={onRetake}>共通の行がないので区間 {index + 2} を撮り直す</button>
        <button type="button" onClick={onClose}>継ぎ目一覧に戻る</button>
      </div>
    </fieldset>
  )
}
