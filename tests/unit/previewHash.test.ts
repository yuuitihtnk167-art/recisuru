import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectZipHash } from '../../src/backup/inspect'

const MiB = 1024 * 1024
const job = () => ({ signal: new AbortController().signal, progress: vi.fn() })
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

describe('ZIP全体の照合', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('小容量では標準機能で全バイトを照合し、利用拒否時は同じ値を小分けで計算する', async () => {
    const bytes = new Uint8Array(530001).fill(47)
    const blob = new Blob([bytes])
    const api = vi.spyOn(crypto.subtle, 'digest')
    const first = job()
    expect(await inspectZipHash(blob, first)).toBe(hash(bytes))
    expect(api).toHaveBeenCalledTimes(1)
    expect(first.progress.mock.calls).toEqual([[0, blob.size], [blob.size, blob.size]])
    api.mockRejectedValueOnce(new DOMException('unavailable', 'NotSupportedError'))
    const fallback = job()
    expect(await inspectZipHash(blob, fallback)).toBe(hash(bytes))
    expect(fallback.progress.mock.calls.map(([n]) => n)).toEqual([0, 262144, 524288, blob.size])
  })

  it('8 MiB超は全体を一括で読まず、端数を含む連続した1つのSHA-256を検証', async () => {
    const bytes = new Uint8Array(8 * MiB + 1)
    bytes[bytes.length - 1] = 123
    const blob = new Blob([bytes])
    const whole = vi.spyOn(blob, 'arrayBuffer')
    const api = vi.spyOn(crypto.subtle, 'digest')
    const task = job()
    expect(await inspectZipHash(blob, task)).toBe(hash(bytes))
    expect(whole).not.toHaveBeenCalled()
    expect(api).not.toHaveBeenCalled()
    expect(task.progress.mock.calls).toEqual(Array.from({ length: 34 }, (_, i) =>
      [Math.min(blob.size, i * 262144), blob.size]))
  })

  it('大容量照合を中止した後は次のブロックを読まない', async () => {
    const ctrl = new AbortController()
    const blob = new Blob([new Uint8Array(9 * MiB)])
    const slice = vi.spyOn(blob, 'slice')
    await expect(inspectZipHash(blob, { signal: ctrl.signal, progress(n) { if (n) ctrl.abort() } }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(slice).toHaveBeenCalledTimes(1)
  })
})
