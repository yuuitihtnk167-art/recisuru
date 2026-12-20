import { useMemo, useState } from 'react'
import type { previewPlan } from './images'
import type { ReceiptEdit } from './receiptGeometry'
import { straightenSource } from './straightSource'

type Source = ReturnType<typeof previewPlan>

function evaluate(base: Source | undefined): ReturnType<typeof straightenSource> | undefined {
  if (!base?.plan.outline) return
  try {
    return straightenSource(base)
  } catch {
    return { reason: '補正処理に失敗（元の合成画像を保持）' }
  }
}

export function useStraightening(base: Source | undefined) {
  // One decision per stitch. Never use a corrected preview as input.
  const result = useMemo(() => evaluate(base), [base])
  const [choice, setChoice] = useState<{ base: Source; disabled: boolean; edit: ReceiptEdit | null }>()
  if (choice && choice.base !== base) setChoice(undefined)
  const current = choice?.base === base ? choice : undefined
  const corrected = result?.corrected
  const enabled = Boolean(corrected && !current?.disabled)
  const saveEdit = (edit: ReceiptEdit | null) => {
    if (base && enabled) setChoice({ base, disabled: false, edit })
  }
  const toggle = () => {
    if (base && corrected) {
      setChoice(previous => ({ base, disabled: enabled, edit: previous?.edit ?? null }))
    }
  }
  const metrics = corrected
    ? `直線化補正 ${enabled ? 'ON' : 'OFF'}・中心線の推定振れ幅 ${(result.before * 100).toFixed(1)}% → ${(result.after * 100).toFixed(1)}%・${corrected.milliseconds.toFixed(0)} ms`
    : result && `直線化補正 不採用・${result.reason}`
  return {
    source: enabled ? corrected : base, enabled, edit: current?.edit ?? null, saveEdit,
    control: result && { enabled, toggle: corrected ? toggle : undefined, metrics },
  }
}
