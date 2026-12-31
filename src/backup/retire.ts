import { inspectPart } from './inspect'
import type { Proof } from './archive'
import type { UpdatePlan } from './update'

type Handle = FileSystemFileHandle & {
  requestPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>
  remove?: () => Promise<void>
}
type Picker = (options: { multiple: boolean; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<Handle[]>
const picker = () => (window as Window & { showOpenFilePicker?: Picker }).showOpenFilePicker
// Only keep handles for files the user selected in this view. Never resolve a name in a guessed directory.
const selected = new WeakMap<File, Handle>()

export async function pickZip(input: HTMLInputElement, choose: (files: File[]) => void, fallback = () => input.click()) {
  const open = picker()
  if (!open) return fallback()
  try {
    const handles = await open.call(window, { multiple: input.multiple,
      types: [{ description: 'バックアップZIP', accept: { 'application/zip': ['.zip'] } }] })
    const files = await Promise.all(handles.map(h => h.getFile()))
    files.forEach((f, i) => selected.set(f, handles[i]))
    choose(files)
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'AbortError')) fallback()
  }
}

export function savedHandle(file: File, handle?: FileSystemFileHandle) {
  return handle ?? selected.get(file)
}

type Original = UpdatePlan['originals'][number]
export type Verified = Proof & { verified?: string; actualName?: string }

export const stages = {
  permission: '削除権限の確認', original: '更新前のZIPの再照合', updated: '更新版の再照合',
  final: '削除直前の再照合', remove: '削除の要求', confirm: '削除後の確認',
}
type Stage = keyof typeof stages
const limits = { permission: 30000, original: 120000, updated: 120000, final: 120000, remove: 20000, confirm: 15000 }
export type Step = { stage: Stage; part: number; total: number; attempt?: number }
export type Removal = {
  removed: number
  reason: 'done' | 'manual' | 'changed' | 'failed' | 'cancelled' | 'unknown' | 'stopped'
  step?: Step
  timedOut?: boolean
  elapsed?: Partial<Record<Stage, number>>
}

// Bound a single provider operation. A late response must never advance the deletion loop.
// remove() itself cannot be cancelled, so a missed acknowledgement is inconclusive.
export async function bounded<T>(stage: Stage, parent: AbortSignal, action: (signal: AbortSignal) => Promise<T>) {
  parent.throwIfAborted()
  const controller = new AbortController()
  const timeout = new DOMException('No response', 'TimeoutError')
  const ms = limits[stage]
  const deadline = performance.now() + ms
  const abort = () => controller.abort(parent.reason)
  parent.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(timeout), ms)
  try {
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
    })
    const value = await Promise.race([action(controller.signal), stopped])
    controller.signal.throwIfAborted()
    if (performance.now() >= deadline) throw timeout
    return value
  } finally {
    clearTimeout(timer)
    parent.removeEventListener('abort', abort)
  }
}

// Only re-read the selected handle. Visibility can lag behind a provider's response.
// All reads and delays share the existing 15-second confirmation deadline.
export async function confirmRemoval(handle: Pick<Handle, 'getFile'>, signal: AbortSignal, attempt: (n: number) => void) {
  for (const [i, delay] of [0, 1000, 3000, 6000].entries()) {
    signal.throwIfAborted()
    if (delay) await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', cancel)
        resolve()
      }, delay)
      function cancel() { clearTimeout(timer); reject(signal.reason) }
      signal.addEventListener('abort', cancel, { once: true })
    })
    signal.throwIfAborted()
    attempt(i + 1)
    try { await handle.getFile() }
    catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') return true
      if (e instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(e.name)) return false
    }
  }
  return false
}

export async function removeOriginals(old: Original[], saved: Verified[], handles: Map<string, FileSystemFileHandle>,
  setId: string, signal: AbortSignal, progress: (step: Step, removed: number) => void): Promise<Removal> {
  let removed = 0
  let step: Step | undefined
  const elapsed: Partial<Record<Stage, number>> = {}
  const result = (reason: Removal['reason'], timedOut = false): Removal => ({ reason, removed, step, timedOut, elapsed })
  const targets = old.map(o => selected.get(o.file))
  const outputs = saved.map(p => handles.get(p.hash))
  if (!old.length || !saved.length || saved.some(p => !p.verified) || old.some(o => o.setId === setId)) return result('changed')
  if (targets.some(h => !h?.remove || !h.requestPermission) || outputs.some(h => !h)) return result('manual')

  async function run<T>(stage: Stage, index: number, action: (signal: AbortSignal) => Promise<T>) {
    signal.throwIfAborted()
    step = { stage, part: index + 1, total: stage === 'updated' ? saved.length : old.length }
    progress(step, removed)
    const start = performance.now()
    try { return await bounded(stage, signal, action) }
    finally { elapsed[stage] = Math.round(performance.now() - start) }
  }

  function matches(stage: 'original' | 'updated' | 'final', i: number) {
    const updated = stage === 'updated'
    const handle = updated ? outputs[i]! : targets[i]!
    return run(stage, i, async active => {
      const file = await handle.getFile()
      active.throwIfAborted()
      const checked = await inspectPart(file, active, () => {})
      const m = checked.manifest
      return checked.hash === (updated ? saved[i].hash : old[i].hash) &&
        m.setId === (updated ? setId : old[i].setId) && m.part === i + 1 &&
        m.totalParts === (updated ? saved.length : old.length)
    })
  }
  try {
    for (const [i, h] of targets.entries()) {
      if (await run('permission', i, () => h!.requestPermission!({ mode: 'readwrite' })) !== 'granted') return result('manual')
    }
    for (const i of old.keys()) if (!await matches('original', i)) return result('changed')
    for (const i of saved.keys()) if (!await matches('updated', i)) return result('changed')
    for (const [i, target] of targets.entries()) {
      if (!await matches('final', i)) return result('changed')
      let missed: Step | undefined
      let expired = false
      try { await run('remove', i, () => target!.remove!()) }
      catch (e) {
        // Providers can apply a request even when the acknowledgement never arrives.
        missed = step
        expired = e instanceof DOMException && e.name === 'TimeoutError'
        if (signal.aborted) return result('unknown')
      }
      let gone = false
      try {
        gone = await run('confirm', i, active => confirmRemoval(target!, active, attempt => {
          progress({ stage: 'confirm', part: i + 1, total: old.length, attempt }, removed)
        }))
      } catch (e) {
        if (!missed) throw e
      }
      if (!gone) {
        if (missed) step = missed
        return result('unknown', expired)
      }
      removed++
      if (missed && removed < old.length) {
        step = missed
        return result('stopped', expired)
      }
    }
    return result('done')
  } catch (e) {
    const timeout = e instanceof DOMException && e.name === 'TimeoutError'
    if (step?.stage === 'confirm') return result('unknown', timeout)
    if (step?.stage === 'remove') return result('unknown', timeout)
    if (step?.stage === 'permission') return result('manual', timeout)
    return result(timeout || signal.aborted ? 'stopped' : 'changed', timeout)
  }
}
