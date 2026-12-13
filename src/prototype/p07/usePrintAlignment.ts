import { useEffect, useMemo, useState } from 'react'
import { compareSegments, maxManualOverlap, minManualOverlap, printImage, printPlacement, strokeCorrelation } from './images'
import type { SeamAdjustment, Shot } from './images'
import type { matchPrint, PrintImage } from './printMatch'

type Evidence = ReturnType<typeof matchPrint>
type Alignment = {
  adjustment?: SeamAdjustment
  reason: string
  count: number
  matches: number
  error?: number
  correlation?: number
  verified?: number
  elapsed: number
  conflict: boolean
}
type Entry = { second: Shot; alignment: Alignment }
const cache = new WeakMap<Shot, Entry>()

export function assessAlignment(first: Shot, second: Shot, a: PrintImage, b: PrintImage, evidence: Evidence) {
  const { model } = evidence
  const legacy = compareSegments(first, second)
  const trusted = legacy.confident && !first.reviewSeam && !second.reviewSeam
  const report = { count: model?.count ?? 0, matches: evidence.matches, error: model?.error, verified: model?.verified, conflict: false, correlation: undefined as number | undefined }
  if (!model?.reliable) return { ...report, reason: '特徴点不足・分布または誤差を確認' }
  const adjustment = printPlacement(first, second, a, b, model)
  const { scale, fraction, x } = adjustment
  if (fraction < minManualOverlap || fraction > maxManualOverlap || Math.abs(x) > 0.32 || scale < 0.55 || scale > 1.8) {
    return { ...report, reason: '特徴点候補は位置・倍率の範囲外' }
  }
  report.correlation = strokeCorrelation(first, second, adjustment)
  if (report.correlation < (model.sparse ? 0.5 : 0.2)) return { ...report, reason: '印字の再確認で保留', conflict: true }
  if (trusted && Math.abs(fraction - legacy.fraction) > 0.025) {
    return { ...report, reason: '行の照合と不一致', conflict: true }
  }
  if (trusted && Math.abs(fraction - legacy.fraction) < 0.006 && Math.abs(x) < 0.008
    && Math.abs(scale - 1) < 0.01 && Math.abs(adjustment.rotation) < 0.006) {
    return { ...report, reason: '行の照合と一致' }
  }
  return { ...report, adjustment, reason: '印字で整列' }
}

function runPair(first: Shot, second: Shot, signal: AbortSignal): Promise<Alignment> {
  const start = performance.now()
  return new Promise((resolve, reject) => {
    const a = printImage(first), b = printImage(second)
    const worker = new Worker(new URL('./print.worker.ts', import.meta.url), { type: 'module' })
    const stop = () => {
      clearTimeout(timer)
      worker.terminate()
      signal.removeEventListener('abort', cancel)
    }
    const cancel = () => { stop(); reject(new Error('Alignment stopped')) }
    const timer = setTimeout(cancel, 8000)
    signal.addEventListener('abort', cancel)
    worker.onerror = cancel
    worker.onmessageerror = cancel
    worker.onmessage = ({ data }: MessageEvent<Evidence>) => {
      stop()
      try {
        resolve({ ...assessAlignment(first, second, a, b, data), elapsed: performance.now() - start })
      } catch (error) { reject(error) }
    }
    worker.postMessage([a, b], [a.pixels.buffer, b.pixels.buffer, a.detail.buffer, b.detail.buffer])
  })
}

// Work on one pair at a time, even during continued shooting. Never apply a
// late result to a retake, or replace an edit after the editor has opened.
export function usePrintAlignment(shots: Shot[]) {
  const [revision, refresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function align() {
      for (let i = 1; i < shots.length; i++) {
        const first = shots[i - 1], second = shots[i]
        if (cache.get(first)?.second === second) continue
        let alignment: Alignment
        try {
          alignment = await runPair(first, second, signal)
        } catch {
          alignment = { count: 0, matches: 0, elapsed: 0, conflict: false, reason: '特徴点処理を見送り' }
        }
        if (signal.aborted) return
        cache.set(first, { second, alignment })
        refresh(n => n + 1)
      }
    }
    void align()
    return () => controller.abort()
  }, [shots])
  return useMemo(() => shots.slice(1).map((shot, index) => {
    const entry = cache.get(shots[index])
    return entry?.second === shot ? entry.alignment : undefined
  }), [shots, revision])
}
