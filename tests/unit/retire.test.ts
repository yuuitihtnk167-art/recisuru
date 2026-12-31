import { expect, it, vi } from 'vitest'
import { bounded, confirmRemoval, stages } from '../../src/backup/retire'

it.each([
  ['permission', 30000], ['original', 120000], ['updated', 120000],
  ['final', 120000], ['remove', 20000], ['confirm', 15000],
] as const)('%s の期限と応答待ちの解除', async (stage, ms) => {
  vi.useFakeTimers()
  try {
    let read!: AbortSignal
    const pending = bounded(stage, new AbortController().signal, signal => {
      read = signal
      return new Promise(() => {})
    })
    const failure = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })
    await vi.advanceTimersByTimeAsync(ms - 1)
    expect(read.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await failure
    expect(read.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('中断後に処理を開始せず、待機中の処理も解除する', async () => {
  const controller = new AbortController()
  const action = vi.fn(() => new Promise<void>(() => {}))
  const pending = bounded('original', controller.signal, action)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  for (const step of Object.keys(stages) as (keyof typeof stages)[]) {
    await expect(bounded(step, controller.signal, action)).rejects.toMatchObject({ name: 'AbortError' })
  }
  expect(action).toHaveBeenCalledTimes(1)
})

it('削除直後の存在と一時エラーを再確認し、消失が分かった時点で終了', async () => {
  vi.useFakeTimers()
  try {
    const getFile = vi.fn().mockResolvedValueOnce(new File([], 'sample.zip'))
      .mockRejectedValueOnce(new DOMException('busy', 'NotReadableError'))
      .mockRejectedValueOnce(new DOMException('gone', 'NotFoundError'))
    const confirm = bounded('confirm', new AbortController().signal, s => confirmRemoval({ getFile }, s, () => {}))
    expect(getFile).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(999)
    expect(getFile).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(getFile).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await confirm).toBe(true)
    expect(getFile).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('旧版が見え続ける場合は最大4回。再確認の待機中も中断可能', async () => {
  vi.useFakeTimers()
  try {
    const getFile = vi.fn(async () => new File([], 'old.zip'))
    const check = (s: AbortSignal) => confirmRemoval({ getFile }, s, () => {})
    const controller = new AbortController()
    const pending = bounded('confirm', controller.signal, check)
    await vi.advanceTimersByTimeAsync(10000)
    expect(await pending).toBe(false)
    expect(getFile).toHaveBeenCalledTimes(4)
    const interrupted = bounded('confirm', controller.signal, check)
    await vi.advanceTimersByTimeAsync(200)
    controller.abort()
    await expect(interrupted).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(15000)
    expect(getFile).toHaveBeenCalledTimes(5)
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})
