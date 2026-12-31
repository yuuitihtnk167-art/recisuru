import { useLayoutEffect, useSyncExternalStore, type MouseEvent } from 'react'

import type { Receipt, ReceiptFields } from '../receipts/storage'

type InfoDraft = { base: Receipt; fields: ReceiptFields }
type Layer = 'form' | 'zoom' | 'plan' | 'archive'
type Entry = { restored?: Set<string>; search: string; info?: InfoDraft; saveCount?: number; saved?: { id: string; updated: boolean }; layer?: Layer; close?: () => void }
type Protection = 'dirty' | 'busy'
const root: Entry = { search: '' }
const stack = [root]
const listeners = new Set<() => void>()
const localBack = new Map<() => void, number>()
function inlineAction() {
  return [...localBack].sort((a, b) => a[1] - b[1]).at(-1)?.[0]
}
const guards = new Map<symbol, { level: number; kind: Protection }>()
const current = () => stack[stack.length - 1]
const level = () => stack.length - 1
let moving = false
let arrived: (() => void) | undefined

function notify() {
  listeners.forEach(listener => listener())
}

function write(entry: Entry, replace = false) {
  if (replace) stack.pop()
  stack.push(entry)
  const state = { recisuru: level(), parents: stack.slice(0, -1).map(item => item.search) }
  if (replace) history.replaceState(state, '', location.pathname + entry.search)
  else history.pushState(state, '', location.pathname + entry.search)
}

function push(entry: Entry) {
  write(entry)
  notify()
  if (!entry.layer) window.scrollTo(0, 0)
}

// Only URL queries and depth go in history. Files, drafts and close handlers stay in this document.
export function startNavigation() {
  const initial = location.search
  const params = new URLSearchParams(initial)
  const view = params.get('view')
  const receipt = params.get('receipt')
  history.scrollRestoration = 'manual'
  const parents: string[] = []
  if (initial && (view || params.has('p07'))) {
    parents.push('')
    if (view === 'edit' || (view === 'receipts' && (receipt || params.has('trash')))) parents.push('?view=receipts')
    if (view === 'receipts' && receipt && params.has('trash')) parents.push('?view=receipts&trash=1')
    if (view === 'edit' && receipt) parents.push('?view=receipts&receipt=' + encodeURIComponent(receipt))
    if (view === 'preview' || view === 'backup' || view === 'update') parents.push('?view=backups')
  }
  // Reuse our existing depth on reload rather than growing the back stack.
  const prior: string[] | undefined = history.state?.parents
  if (Array.isArray(prior) && prior.length === history.state.recisuru) {
    stack.splice(0, 1, ...[...prior, initial].map(search => ({ search })))
  } else {
    const path = [...parents, initial]
    path.forEach((search, i) => write({ search }, i === 0))
  }
  window.addEventListener('popstate', onPop)
  window.addEventListener('beforeunload', event => {
    if (guards.size) event.preventDefault()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// Identity survives child views but expires when this branch of history is popped.
export function receiptListEntry(trash = false) {
  return stack.slice().reverse().find(entry => {
    const params = new URLSearchParams(entry.search)
    return !entry.layer && params.get('view') === 'receipts' && !params.has('receipt')
      && (params.get('trash') === '1') === trash
  })
}

export function useRoute() {
  return useSyncExternalStore(subscribe, current, () => root)
}

export function useProtection(dirty: boolean, busy = false, parent = false) {
  useLayoutEffect(() => {
    if (!dirty && !busy) return
    const key = Symbol()
    guards.set(key, { level: level() - (parent ? 1 : 0), kind: busy ? 'busy' : 'dirty' })
    return () => { guards.delete(key) }
  }, [dirty, busy, parent])
}

// Inline views (camera and ZIP photos) can disappear without a route change.
// Register only while visible so closing them cannot leave stale history entries.
export function useLocalBack(active: boolean, close: () => void, priority = 0) {
  useLayoutEffect(() => {
    if (!active) return
    localBack.set(close, priority)
    return () => { localBack.delete(close) }
  }, [active, close, priority])
}

function protection(target: number) {
  const active = [...guards.values()]
  if (active.some(g => g.kind === 'busy')) return 'busy'
  if (active.some(g => g.level > target)) return 'dirty'
}

function confirmExit(kind: Protection, proceed: () => void) {
  if (document.querySelector('dialog[open]')) return
  const dialog = document.createElement('dialog')
  dialog.className = 'exit-confirm'
  dialog.setAttribute('aria-labelledby', 'exit-title')
  const busy = kind === 'busy'
  dialog.innerHTML = '<h2 id="exit-title">' + (busy ? '処理中です' : '変更を破棄しますか？') +
    '</h2><p>' + (busy ? '処理が終わるまでお待ちください。' : '保存していない内容は失われます。') +
    '</p><button>' + (busy ? '閉じる' : '続ける') + '</button>'
  dialog.querySelector('button')!.onclick = () => dialog.close()
  if (!busy) {
    const discard = document.createElement('button')
    discard.textContent = '破棄して戻る'
    discard.onclick = () => { dialog.close(); proceed() }
    dialog.append(discard)
  }
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}

function travel(target: number, then?: () => void) {
  if (moving) return
  if (target === level()) { then?.(); return }
  moving = true
  arrived = then
  history.go(target - level())
}

function onPop(event: PopStateEvent) {
  const target = event.state?.recisuru
  if (!Number.isInteger(target)) return
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')
  const close = inlineAction()
  const kind = protection(target)
  if (!moving && (dialog || close || kind || target > level())) {
    // Return to the existing entry before showing a native dialog. Pushing a
    // replacement here causes Android to skip it on consecutive Back presses.
    moving = true
    arrived = () => {
      if (dialog) dialog.close()
      else if (close && target < level() && kind !== 'busy') close()
      else if (kind && target < level()) confirmExit(kind, () => travel(target))
    }
    history.go(level() - target)
    return
  }
  const callback = arrived
  moving = false
  arrived = undefined
  if (target < level()) {
    const old = current()
    stack.splice(target + 1).reverse().forEach(entry => entry.close?.())
    notify()
    if (old.search !== current().search) window.scrollTo(0, 0)
    // A reload drops transient layers such as zoom; skip their duplicate URL.
    else if (!old.layer && !callback && level()) travel(level() - 1)
  }
  callback?.()
}

export function back(home = false, closeInline = true) {
  if (moving || !level()) return
  const target = home ? 0 : level() - 1
  const kind = protection(target)
  const close = inlineAction()
  if (!home && closeInline && close && kind !== 'busy') close()
  else if (kind) confirmExit(kind, () => travel(target))
  else travel(target)
}

export function layer(name: Layer, close?: () => void) {
  if (moving || current().layer === name) return
  const entry = { search: current().search, layer: name, close }
  if (current().layer === 'zoom') {
    write(entry, true)
    notify()
  } else push(entry)
}

export function leaveLayer() { travel(level() - 1) }

export function navigate(search: string, committed = false) {
  if (moving || search === current().search) return
  const parent = stack.map(item => item.search).lastIndexOf(search)
  const target = parent >= 0 ? parent : level()
  const go = () => parent >= 0 ? travel(target) : push({ search })
  const kind = !committed && protection(parent >= 0 ? target : -1)
  if (kind) confirmExit(kind, go)
  else go()
}

// Keep unsaved fields only in this history branch, never in URLs or history.state.
export function editWithInfo(base: Receipt, fields?: ReceiptFields) {
  if (moving || current().layer !== 'form') return
  const info = fields ? { base, fields } : undefined
  current().info = info
  push({ search: '?view=edit&receipt=' + encodeURIComponent(base.receiptId), info })
}

function showSavedReceipt(id: string, updated: boolean) {
  // A hardware Back during a write may still be bouncing back to the busy screen.
  if (moving) {
    arrived = () => showSavedReceipt(id, updated)
    return
  }
  // Reuse the exact list entry (including its query and position) for edits.
  const list: Entry = (updated && receiptListEntry()) || { search: '?view=receipts' }
  travel(0, () => {
    // A form and its list share the same view. Start a fresh read after each commit.
    list.saveCount = (list.saveCount ?? 0) + 1
    list.saved = { id, updated }
    push(list)
  })
}

export function savedNewReceipt(id: string) { showSavedReceipt(id, false) }
export function savedReceiptEdit(id: string) { showSavedReceipt(id, true) }

export function savedDetail(search: string) {
  const list = stack.findIndex(item => item.search === '?view=receipts')
  travel(Math.max(0, list), () => {
    if (list < 0) write({ search: '?view=receipts' })
    push({ search })
  })
}

export function follow(event: MouseEvent) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
  const a = (event.target as Element).closest('a')
  if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin || a.pathname !== location.pathname || a.hash) return
  event.preventDefault()
  navigate(a.search)
}


export function showRestored(ids: string[]) {
  const done = () => travel(0, () => push({ search: '?view=receipts', restored: new Set(ids) }))
  if (moving) arrived = done
  else done()
}
