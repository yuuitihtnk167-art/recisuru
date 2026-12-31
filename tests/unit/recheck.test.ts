import { describe, expect, it, vi } from 'vitest'
import { Diagnostic, recheck } from '../../src/backup/recheck'

const proof = { name: 'test.zip', hash: '', manifestHash: '', count: 1, images: 2, size: 20 }
const status = () => {}

describe('書き出し済みZIPの再取得', () => {
  it('再取得の権限拒否では停止し、例外のパスやメッセージを残さない', async () => {
    const log = new Diagnostic()
    const getFileHandle = vi.fn(async () => { throw new DOMException('秘密の保存先', 'NotAllowedError') })
    const original = { getFile: async () => { throw new DOMException('秘密の名前', 'NotFoundError') } }
    const job = { signal: new AbortController().signal, progress: status }
    await expect(recheck({ getFileHandle }, original, proof, job, log, status)).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(getFileHandle.mock.calls).toEqual([[proof.name]])
    expect(log.stage).toBe('再取得')
    expect(log.failures).toEqual(['1回目 ファイルを開く / NotFoundError'])
    expect(log.record(new DOMException('秘密', '秘密の例外名'))).toBe('Unknown')
    expect(JSON.stringify(log)).not.toContain('秘密')
  })

  it('ファイルを開いている間も中止でき、遅れて返っても照合しない', async () => {
    let finish!: (value: File) => void
    const original = { getFile: () => new Promise<File>(resolve => { finish = resolve }) }
    const getFileHandle = vi.fn()
    const log = new Diagnostic()
    const controller = new AbortController()
    const job = { signal: controller.signal, progress: vi.fn() }
    const task = recheck({ getFileHandle }, original, proof, job, log, status)
    controller.abort()
    await expect(task).rejects.toMatchObject({ name: 'AbortError' })
    finish(new File(['dummy'], proof.name))
    await Promise.resolve()
    expect(log.stage).toBe('ファイルを開く')
    expect(job.progress).not.toHaveBeenCalled()
    expect(getFileHandle).not.toHaveBeenCalled()
  })
})

