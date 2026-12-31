import { verifyArchive, type Job, type Proof } from './archive'

type Stage = 'フォルダー選択' | '同名確認' | 'ファイル作成' | '書き込み' | '書き込み終了' |
  '再取得' | 'ファイルを開く' | 'ZIP全体の読込' | 'ZIP内部の検査' | '元データ確認' | '再試行待ち'

const transient = new Set(['NotFoundError', 'NotReadableError', 'InvalidStateError', 'NetworkError', 'TimeoutError'])
const known = new Set([...transient, 'NotAllowedError', 'SecurityError', 'QuotaExceededError', 'AbortError',
  'TypeError', 'RangeError', 'SyntaxError', 'Error', 'DataError', 'NoModificationAllowedError'])

// Do not retain provider messages, paths, exception stacks, receipt data or file handles.
export class Diagnostic {
  stage: Stage = 'フォルダー選択'
  attempt = 1
  failures: string[] = []
  record(error: unknown) {
    const name = error instanceof Error && known.has(error.name) ? error.name : 'Unknown'
    this.failures.push(this.attempt + '回目 ' + this.stage + ' / ' + name)
    return name
  }
}

function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, ms)
    function abort() { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
  })
}

// File handles do not take an AbortSignal. Ignore results arriving after cancellation.
function read<T>(pending: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    if (signal.aborted) abort()
  })
}

export async function inspectSaved(file: File, proof: Proof, job: Job, log: Diagnostic) {
  log.stage = 'ZIP全体の読込'
  await read(verifyArchive(file, proof, job, () => { log.stage = 'ZIP内部の検査' }), job.signal)
  job.signal.throwIfAborted()
}

// A read-only API by construction. Only the first attempt uses the handle we wrote to.
// Subsequent attempts ask the same provider for the exact same name, never create it.
export async function recheck(folder: Pick<FileSystemDirectoryHandle, 'getFileHandle'>,
  original: Pick<FileSystemFileHandle, 'getFile'> | undefined, proof: Proof, job: Job, log: Diagnostic,
  status: (text: string) => void) {
  const delays = [1000, 3000, 6000]
  const { signal } = job
  for (let i = 0; ; i++) {
    log.attempt = i + 1
    status(i === 0 ? '' : '（' + log.attempt + '回目）')
    try {
      signal.throwIfAborted()
      log.stage = '再取得'
      const handle = i === 0 && original ? original : await read(folder.getFileHandle(proof.name), signal)
      signal.throwIfAborted()
      log.stage = 'ファイルを開く'
      const file = await read(handle.getFile(), signal)
      signal.throwIfAborted()
      await inspectSaved(file, proof, job, log)
      return file
    } catch (err) {
      signal.throwIfAborted()
      if (i >= delays.length || !(err instanceof Error) || !transient.has(err.name)) throw err
      log.record(err)
      log.stage = '再試行待ち'
      status('読み込めませんでした。' + delays[i] / 1000 + '秒後にもう一度確認します')
      await wait(delays[i], signal)
    }
  }
}

