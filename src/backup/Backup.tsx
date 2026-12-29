import { useEffect, useRef, useState } from 'react'
import { bytesToHex } from '@noble/hashes/utils.js'
import { createArchive, filename, verifyArchive, type Job, type Proof, type SetInfo } from './archive'
import { ensureCurrent, partition, snapshot, type Snapshot } from './snapshot'
import './backup.css'

type RecordPart = Proof & { folder?: string; verified?: string }
type Session = { info: SetInfo; revision: number; parts: RecordPart[] }
type Plan = { data: Snapshot; parts: ReturnType<typeof partition>; key: string }
const chooseFolder = (window as Window & {
  showDirectoryPicker?: (options: { mode: string; id: string }) => Promise<FileSystemDirectoryHandle>
}).showDirectoryPicker
const mb = (n: number) => (n / 1048576).toFixed(2) + ' MiB'
function message(e: unknown) {
  if (e instanceof DOMException) {
    if (e.name === 'AbortError') return '中止しました。'
    if (e.name === 'QuotaExceededError') return '保存容量が不足しています。空き容量を確認してください。'
    if (e.name === 'NotAllowedError') return '保存の許可を確認するか、ダウンロードをお試しください。'
  }
  return e instanceof Error && /[ぁ-んァ-ヶ一-龥]/.test(e.message) ? e.message : '処理できませんでした。空き容量やファイルを確認して再試行してください。'
}

function start(plan: Plan): Session {
  const source = import.meta.env.MODE === 'pixel' ? 'test' : location.hostname.endsWith('.github.io') ? 'public' : 'dev'
  return { revision: plan.data.active.revision, parts: [], info: {
    setId: bytesToHex(crypto.getRandomValues(new Uint8Array(8))), source, createdAt: new Date().toISOString(),
    totalParts: plan.parts.length, totalCount: plan.data.receipts.length,
  } }
}

function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

export default function Backup() {
  const [plan, setPlan] = useState<Plan | null>()
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [status, setStatus] = useState('')
  const [progress, setProgress] = useState(0)
  const busy = useRef<AbortController | null>(null)
  const folder = useRef<FileSystemDirectoryHandle | null>(null)
  useEffect(() => {
    let live = true
    snapshot().then(data => {
      if (!live) return
      if (!data || !data.receipts.length) return setPlan(null)
      const next = { data, parts: partition(data), key: 'recisuru.full.v1.' + data.active.datasetId }
      setPlan(next)
      let saved: Session | undefined
      try {
        const value = JSON.parse(localStorage.getItem(next.key) ?? 'null')
        if (value?.revision === data.active.revision && value.info?.totalParts === next.parts.length &&
          Array.isArray(value.parts) && value.parts.every((p: RecordPart, i: number) => p?.name === filename(value.info, i + 1))) saved = value
      } catch { setWarning('この画面を閉じる前に照合してください。') }
      setSession(saved ?? start(next))
    }).catch(e => { if (live) setError(message(e)) })
    return () => { live = false; busy.current?.abort() }
  }, [])

  function remember(next: Session) {
    setSession(next)
    try { localStorage.setItem(plan!.key, JSON.stringify(next)) }
    catch { setWarning('照合用の控えを保存できません。この画面を閉じる前に照合してください。') }
  }

  async function run(label: string, action: (job: Job) => Promise<void>) {
    if (busy.current) return
    const controller = new AbortController()
    busy.current = controller
    setStatus(label)
    setProgress(0)
    setError('')
    try {
      await action({ signal: controller.signal, progress: (done, total) => setProgress(Math.round(done / total * 100)) })
    } catch (e) { setError(controller.signal.aborted ? '中止しました。' : message(e)) }
    finally { busy.current = null; setStatus('') }
  }

  const preview = <a href="?view=preview">バックアップZIPの内容を確認 ›</a>
  if (!plan || !session) return <main className="backup"><div><a href="./">ホームに戻る</a>
    <h1>全件バックアップ</h1>
    {preview}
    {error ? <p role="alert">{error}</p> : <p>{plan === null ? 'この環境にレシートがありません。接続先を確認してください。' : '保存内容を確認中…'}</p>}
  </div></main>

  const { data, parts } = plan
  const { info } = session
  const index = session.parts.length
  const complete = !status && !error && index === parts.length && session.parts.every(p => p.verified)
  const next = parts[index]

  function check(i: number, file: File) {
    void run('ZIPの内容を照合中', async job => {
      remember({ ...session!, parts: session!.parts.map((p, j) => j === i ? { ...p, verified: undefined } : p) })
      await verifyArchive(file, session!.parts[i], job)
      await ensureCurrent(data.active)
      job.signal.throwIfAborted()
      remember({ ...session!, parts: session!.parts.map((p, j) => j === i ? { ...p, verified: new Date().toISOString() } : p) })
    })
  }

  function write(direct: boolean) {
    void run('ZIPを書き出し中', async job => {
      let stream: FileSystemWritableFileStream | undefined
      let handle: FileSystemFileHandle | undefined
      try {
        if (direct) {
          folder.current ??= await chooseFolder!.call(window, { mode: 'readwrite', id: 'recisuru-full' })
          await ensureCurrent(data.active)
          const name = filename(info, index + 1)
          try {
            await folder.current.getFileHandle(name)
            throw new Error('同名ファイルがあります。別のフォルダーを選択してください。')
          } catch (e) { if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e }
          job.signal.throwIfAborted()
          handle = await folder.current.getFileHandle(name, { create: true })
          if ((await handle.getFile()).size !== 0) throw new Error('既存ファイルへの書き込みを中止しました。')
          stream = await handle.createWritable()
        }
        await ensureCurrent(data.active)
        const { proof, blob } = await createArchive(data, next, info, index + 1, job, stream)
        await ensureCurrent(data.active)
        job.signal.throwIfAborted()
        if (stream) await stream.close()
        else download(blob!, proof.name)
        const saved = { ...proof, folder: direct ? folder.current!.name : undefined }
        const updated = { ...session!, parts: [...session!.parts, saved] }
        remember(updated)
        if (handle) {
          setProgress(0)
          setStatus('保存完了・ファイルを再読込して照合中')
          await verifyArchive(await handle.getFile(), proof, job)
          await ensureCurrent(data.active)
          job.signal.throwIfAborted()
          remember({ ...updated, parts: [...session!.parts, { ...saved, verified: new Date().toISOString() }] })
        }
      } catch (e) {
        await stream?.abort().catch(() => {})
        folder.current = null
        throw e
      }
    })
  }

  return <main className="backup"><div>
    <a href="./">‹ ホーム</a>
    <h1>全件バックアップ</h1>
    {!status && preview}
    <section><strong>{data.receipts.length}件</strong>　画像 {mb(parts.reduce((n, p) => n + p.bytes, 0))}
      <p>{location.origin}</p>
      <p>原本・補正画像・編集情報・購入情報を含む無圧縮ZIPです。暗号化されません。保管先にご注意ください。</p>
      {parts.length > 1 && <p>全{parts.length}冊に分けます。すべてのZIPを保管してください。</p>}
    </section>
    <div aria-live="polite">
      {status && <section><b>{status} {progress}%</b><progress value={progress} max="100"/>
        <button onClick={() => busy.current?.abort()}>中止</button></section>}
      {error && <p role="alert">{error} 元のレシートは変更していません。途中のファイルは使わないでください。</p>}
      {warning && <p>{warning}</p>}
      {complete && <section className="verified"><strong>全{data.receipts.length}件の内容を照合済み</strong>
        <p>原本・編集情報と管理データが書き出し時と一致しました。別の場所へのコピーや同期は未確認です。</p></section>}
    </div>
    {next && <section><h2>① ZIPを保存{parts.length > 1 && '（' + (index + 1) + '/' + parts.length + '）'}</h2>
      {chooseFolder && <button disabled={!!status} onClick={() => write(true)}>フォルダーに保存して照合</button>}
      <button disabled={!!status} onClick={() => write(false)}>ZIPをダウンロード</button>
      <p>ダウンロード後は保存したファイルを選んで照合してください。</p></section>}
    {session.parts.map((p, i) => <section key={p.name}>
      <h2>② {p.verified ? '照合済み' : '保存したZIPを照合'}{parts.length > 1 && '（' + (i + 1) + '/' + parts.length + '）'}</h2>
      <p>{p.name}</p><p>{p.count}件・画像{p.images}枚・{mb(p.size)}</p>
      <p>{p.folder !== undefined ? '保存完了　' + p.folder : p.verified ? '選択ファイルを確認・保存先の場所は未確認' : 'ダウンロードを要求しました。保存完了・内容とも未確認です。'}</p>
      {p.verified && <p>照合日時　{new Date(p.verified).toLocaleString('ja-JP')}</p>}
      <label>ZIPを選択して{p.verified ? '再' : ''}照合
        <input type="file" accept=".zip,application/zip" disabled={!!status} onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) check(i, file)
        }}/></label>
    </section>)}
    {index > 0 && <button disabled={!!status} onClick={() => {
      if (!complete && !confirm('今の照合用の控えを切り替えます。新しい全件ZIPを作成しますか？')) return
      folder.current = null
      setError('')
      setSession(start(plan))
    }}>新しい全件ZIPを作る</button>}
  </div></main>
}
