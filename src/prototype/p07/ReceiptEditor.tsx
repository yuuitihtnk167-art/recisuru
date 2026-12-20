import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ImagePreview } from './ImagePreview'
import { suggestFinishCrop } from './finishCrop'
import { context2d, makeCanvas } from './images'
import { applyReceiptEdit } from './receiptGeometry'
import type { ReceiptEdit } from './receiptGeometry'
export { initialReceiptEdit, scaleReceiptEdit } from './receiptGeometry'
export type { ReceiptEdit } from './receiptGeometry'

type Point = { x: number; y: number }
type Edge = 'top' | 'bottom' | 'left' | 'right'
const edges = [
  { edge: 'top', label: '上辺' }, { edge: 'bottom', label: '下辺' },
  { edge: 'left', label: '左辺' }, { edge: 'right', label: '右辺' },
] as const
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function turn({ x, y }: Point, angle: number) {
  return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) }
}

function gesture(points: Map<number, Point>) {
  const [a, b = a] = [...points.values()]
  return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) }
}

export function hasImageInReceiptCrop(image: HTMLCanvasElement, edit: ReceiptEdit) {
  const { width, height } = image
  const { top, bottom, left, right } = edit.rect
  const center = turn({ x: (left + right - width) / 2 - edit.x, y: (top + bottom - height) / 2 - edit.y }, -edit.angle)
  return Math.abs(center.x) < width * edit.scale / 2 && Math.abs(center.y) < height * edit.scale / 2
}

export function renderReceiptEdit(image: HTMLCanvasElement, edit: ReceiptEdit) {
  const { rect, angle, x, y, scale } = edit
  if (angle === 0 && x === 0 && y === 0 && scale === 1 && rect.left === 0 && rect.top === 0
    && rect.right === image.width && rect.bottom === image.height) return image
  const canvas = makeCanvas(Math.round(rect.right - rect.left), Math.round(rect.bottom - rect.top))
  const ctx = context2d(canvas)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  applyReceiptEdit(ctx, image, edit)
  ctx.drawImage(image, 0, 0)
  return canvas
}

export function ReceiptEditor({ image, initial, saved, onBack, onSeams, autoCrop = true, diagnostics, straight, saveCurrent }: {
  straight?: NonNullable<ReturnType<typeof import('./useStraightening').useStraightening>['control']>
  saveCurrent?: (edit: ReceiptEdit | null) => void
  diagnostics?: boolean
  autoCrop?: boolean
  image: HTMLCanvasElement
  initial: ReceiptEdit
  saved: ReceiptEdit | null
  onBack: (edit: ReceiptEdit | null) => void
  onSeams?: (edit: ReceiptEdit | null) => void
}) {
  const [{ suggestion, log }] = useState(() => {
    const log = diagnostics ? [] as string[] : undefined
    if (!autoCrop || saved) log?.push('既存の調整を優先・四辺の自動探索なし')
    const suggestion = autoCrop && !saved ? suggestFinishCrop(image, initial, log) : initial
    return { suggestion, log }
  })
  const [edit, setEdit] = useState(saved ?? suggestion)
  const latest = useRef(edit)
  const stage = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const baseline = useRef<{ gesture: ReturnType<typeof gesture>; edit: ReceiptEdit } | null>(null)
  const edgeDrag = useRef<{ id: number; edge: Edge; value: number; origin: number; edit: ReceiptEdit } | null>(null)
  const sessionStart = useRef<ReceiptEdit | null>(null)
  const { width, height } = image
  const scaleInView = () => (stage.current?.clientWidth ?? 0) / width

  function update(next: ReceiptEdit) {
    latest.current = next
    setEdit(next)
  }

  function rebase() {
    baseline.current = pointers.current.size ? { gesture: gesture(pointers.current), edit: latest.current } : null
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (pointers.current.size >= 2 || edgeDrag.current || event.button !== 0) return
    if (!pointers.current.size) sessionStart.current = latest.current
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    rebase()
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const begin = baseline.current
    const box = stage.current?.getBoundingClientRect()
    const ratio = scaleInView()
    if (!begin || !box || !ratio || !pointers.current.has(event.pointerId)) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const next = gesture(pointers.current)
    const before = begin.edit
    const two = begin.gesture.distance > 1
    const scale = clamp(before.scale * (two ? next.distance / begin.gesture.distance : 1), 0.5, 3)
    const angle = before.angle + (two ? next.angle - begin.gesture.angle : 0)
    const anchor = { x: (begin.gesture.center.x - box.left) / ratio - width / 2 - before.x,
      y: (begin.gesture.center.y - box.top) / ratio - height / 2 - before.y }
    const moved = turn(anchor, angle - before.angle)
    update({ ...before, scale, angle,
      x: (next.center.x - box.left) / ratio - width / 2 - moved.x * scale / before.scale,
      y: (next.center.y - box.top) / ratio - height / 2 - moved.y * scale / before.scale })
  }

  function end(event: PointerEvent<HTMLDivElement>, canceled = false) {
    if (!pointers.current.delete(event.pointerId)) return
    if (canceled && sessionStart.current) {
      update(sessionStart.current)
      pointers.current.clear()
    }
    rebase()
  }

  function slide(edge: Edge, value: number, before: ReceiptEdit) {
    const { rect } = before
    const gap = Math.max(4, Math.min(width, height) * 0.045)
    const ranges = {
      left: [0, rect.right - gap], right: [rect.left + gap, width],
      top: [0, rect.bottom - gap], bottom: [rect.top + gap, height],
    }
    update({ ...before, rect: { ...rect, [edge]: clamp(value, ranges[edge][0], ranges[edge][1]) } })
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return
    const steps: Record<string, Point> = { ArrowLeft: { x: -4, y: 0 }, ArrowRight: { x: 4, y: 0 },
      ArrowUp: { x: 0, y: -4 }, ArrowDown: { x: 0, y: 4 } }
    const step = steps[event.key]
    if (step) update({ ...edit, x: edit.x + step.x, y: edit.y + step.y })
    else if (event.key === '+' || event.key === '-') update({ ...edit, scale: clamp(edit.scale + (event.key === '+' ? 0.05 : -0.05), 0.5, 3) })
    else if (event.key === '[' || event.key === ']') update({ ...edit, angle: edit.angle + (event.key === '[' ? -0.02 : 0.02) })
    else return
    event.preventDefault()
  }

  const { top, bottom, left, right } = edit.rect
  const kept = edit === initial ? null : edit
  return (
    <section aria-label="切り抜きの編集">
      {straight?.toggle && saveCurrent && (
        <button type="button" aria-pressed={diagnostics ? straight.enabled : undefined}
          onClick={() => { saveCurrent(kept); straight.toggle?.() }}>
          {diagnostics ? `直線化補正 ${straight.enabled ? 'ON' : 'OFF'}（試験）`
            : straight.enabled ? '直線化補正を解除' : '直線化補正を再適用'}
        </button>
      )}
      {diagnostics && straight?.metrics && <p role="status">{straight.metrics}</p>}
      <p id="p07-edit-help">辺を動かして範囲を合わせます。画像は1本指で移動、2本指で拡大・縮小と回転ができます。</p>
      {height > width * 2.5 && <p>画像の外側を上下にスワイプすると、上下の端を表示できます。</p>}
      <div className="p07-rect-scroll">
        <div className="p07-rect-stage" ref={stage} style={{ width: `min(100%, max(152px, ${68 * width / height}svh))` }}>
          <div className="p07-rect-viewport" role="group" aria-label="編集する画像" aria-describedby="p07-edit-help"
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + - [ ]" tabIndex={0}
            onPointerDown={start} onPointerMove={move} onPointerUp={(event) => end(event)}
            onPointerCancel={(event) => end(event, true)} onLostPointerCapture={(event) => end(event, true)}
            onKeyDown={keyboard}>
            <div className="p07-rect-source" style={{
              transform: `translate(${edit.x / width * 100}%, ${edit.y / height * 100}%) rotate(${edit.angle}rad) scale(${edit.scale})`,
            }}>
              <ImagePreview canvas={image} label="調整前の画像" />
            </div>
          </div>
          <svg className="p07-rect-mask" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
            <path fillRule="evenodd" d={`M0 0H${width}V${height}H0Z M${left} ${top}H${right}V${bottom}H${left}Z`} />
            <rect x={left} y={top} width={right - left} height={bottom - top} vectorEffect="non-scaling-stroke" />
          </svg>
          {edges.map(({ edge, label }) => {
            const horizontal = edge === 'top' || edge === 'bottom'
            return (
              <button key={edge} type="button" className="p07-rect-edge" data-edge={edge} aria-label={label}
                style={horizontal ? { left: `${left / width * 100}%`, top: `${edit.rect[edge] / height * 100}%`, width: `${(right - left) / width * 100}%` }
                  : { left: `${edit.rect[edge] / width * 100}%`, top: `${top / height * 100}%`, height: `${(bottom - top) / height * 100}%` }}
                onPointerDown={(event) => {
                  if (pointers.current.size || edgeDrag.current || event.button !== 0) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  edgeDrag.current = { id: event.pointerId, edge, value: edit.rect[edge], origin: horizontal ? event.clientY : event.clientX, edit }
                }}
                onPointerMove={(event) => {
                  const drag = edgeDrag.current
                  const ratio = scaleInView()
                  if (drag?.id !== event.pointerId || !ratio) return
                  slide(drag.edge, drag.value + ((horizontal ? event.clientY : event.clientX) - drag.origin) / ratio, drag.edit)
                }}
                onPointerUp={(event) => { if (edgeDrag.current?.id === event.pointerId) edgeDrag.current = null }}
                onLostPointerCapture={(event) => {
                  const drag = edgeDrag.current
                  if (drag?.id === event.pointerId) { edgeDrag.current = null; update(drag.edit) }
                }}
                onKeyDown={(event) => {
                  const keys = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
                  const direction = keys.indexOf(event.key)
                  if (direction < 0) return
                  event.preventDefault()
                  slide(edge, edit.rect[edge] + (direction ? 4 : -4), edit)
                }}
              ><span aria-hidden="true" /></button>
            )
          })}
        </div>
      </div>
      {!hasImageInReceiptCrop(image, edit) && <p role="alert">切り抜き枠の中に画像を戻してください。</p>}
      <div className="p07-actions">
        {onSeams && <button type="button" onClick={() => onSeams(kept)}>継ぎ目調整に戻る</button>}
        <button type="button" onClick={() => update(suggestion)}>元に戻す</button>
        <button type="button" className="p07-primary" onClick={() => onBack(kept)}>仕上がりを確認</button>
      </div>
      {log && <details className="p07-settings">
        <summary>自動切り抜きの診断</summary>
        <ul>{log.map((line, i) => <li key={i}>{line}</li>)}</ul>
      </details>}
    </section>
  )
}
