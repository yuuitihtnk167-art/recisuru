import Elapsed from './Elapsed'
import UpdateResult from './UpdateResult'
import { pickZip, savedHandle } from './retire'
import { useProtection } from '../app/navigation'
import { useEffect, useRef, useState } from 'react'
import { bytesToHex } from '@noble/hashes/utils.js'
import { createArchive, filename, downloadName, verifyArchive, type Job, type Proof, type SetInfo } from './archive'
import { backupContents, ensureCurrent, partition, snapshot, type Snapshot } from './snapshot'
import { Diagnostic, inspectSaved, recheck } from './recheck'
import { inspectPart } from './inspect'
import { recordUpdate } from './origins'
import type { UpdatePlan } from './update'
import './backup.css'

type RecordPart = Proof & { actualName?: string; folder?: string; verified?: string; failed?: boolean }
type Session = { info: SetInfo; revision: number; parts: RecordPart[] }
type Plan = { base: Snapshot['active']; data: Snapshot; parts: ReturnType<typeof partition>; key: string }
const chooseFolder = (window as Window & {
  showDirectoryPicker?: (options: { mode: string; id: string }) => Promise<FileSystemDirectoryHandle>
}).showDirectoryPicker
const size = (n: number) => n < 1e6 ? Math.ceil(n / 1000) + ' KB' : (n / 1e6).toFixed(1) + ' MB'
function message(e: unknown) {
  if (e instanceof DOMException) {
    if (e.name === 'AbortError') return '中止しました。'
    if (e.name === 'QuotaExceededError') return '保存容量が不足しています。空き容量を確認してください。'
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError') return '保存の許可を確認するか、ダウンロードをお試しください。'
  }
  return e instanceof Error && /[ぁ-んァ-ヶ一-龥]/.test(e.message) ? e.message : '処理できませんでした。空き容量やファイルを確認して再試行してください。'
}

function start(plan: Plan, generation = 0): Session {
  const source = import.meta.env.MODE === 'pixel' ? 'test' : location.hostname.endsWith('.github.io') ? 'public' : 'dev'
  return { revision: plan.base.revision, parts: [], info: {
    generation, ...(generation ? { updated: true } : {}),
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

export default function Backup({ updatePlan }: { updatePlan?: UpdatePlan }) {
  const title = updatePlan ? '更新版のバックアップ' : '全件バックアップ'
  const [plan, setPlan] = useState<Plan | null>()
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [status, setStatus] = useState('')
  useProtection(false, !!status)
  const [diagnostics, setDiagnostics] = useState<string[]>([])
  const [progress, setProgress] = useState(0)
  const [stale, setStale] = useState(false)
  const [workingPart, setWorkingPart] = useState(0)
  const result = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (status || error || workingPart) result.current?.scrollIntoView({ block: 'start' })
  }, [status, error, workingPart])
  const busy = useRef<AbortController | null>(null)
  const [retrySave, setRetrySave] = useState<'folder' | 'download'>()
  // Retain read access only for this screen, keyed by the unique part name.
  const [nativePicker, setNativePicker] = useState(false)
  const outputs = useRef(new Map<string, FileSystemFileHandle>())
  const savedFolders = useRef(new Map<string, FileSystemDirectoryHandle>())
  const folder = useRef<FileSystemDirectoryHandle | null>(null)
  useEffect(() => {
    let live = true
    const loading = updatePlan ? Promise.resolve(updatePlan.data) : snapshot()
    loading.then(raw => {
      if (!live) return
      const data = raw && backupContents(raw)
      if (!data || !data.receipts.length) return setPlan(null)
      const next = updatePlan ?? { data, base: data.active, parts: partition(data), key: 'recisuru.full.v1.' + data.active.datasetId }
      setPlan(next)
      let saved: Session | undefined
      try {
        const value = JSON.parse(localStorage.getItem(next.key) ?? 'null')
        if (value?.info?.generation === (updatePlan?.nextGeneration ?? 0) && value?.revision === next.base.revision && !!value.info?.updated === !!updatePlan &&
          value.info?.totalCount === data.receipts.length && value.info.totalParts === next.parts.length &&
          Array.isArray(value.parts) && value.parts.length <= next.parts.length && value.parts.every((p: RecordPart, i: number) => [filename(value.info, i + 1), filename(value.info, i + 1, true)].includes(p?.name))) saved = value
      } catch { setWarning('この画面を閉じる前に照合してください。') }
      setSession(saved ?? start(next, updatePlan?.nextGeneration))
    }).catch(e => { if (live) setError(message(e)) })
    return () => { live = false; busy.current?.abort() }
  }, [updatePlan])

  function remember(next: Session) {
    setSession(next)
    try { localStorage.setItem(plan!.key, JSON.stringify(next)) }
    catch { setWarning('照合用の控えを保存できません。この画面を閉じる前に照合してください。') }
  }

  async function run(part: number, label: string, action: (job: Job, log: Diagnostic) => Promise<void>) {
    if (busy.current) return
    const controller = new AbortController()
    busy.current = controller
    setRetrySave(undefined)
    setWorkingPart(part)
    setStatus(label)
    setProgress(0)
    setError('')
    const log = new Diagnostic()
    setDiagnostics([])
    try {
      await action({ signal: controller.signal, progress: (done, total) => setProgress(Math.min(99, Math.floor(done / total * 100))) }, log)
    } catch (e) {
      const name = log.record(controller.signal.aborted ? controller.signal.reason : e)
      if (controller.signal.aborted || name === 'AbortError') setError('中止しました。')
      else if (name === 'NotAllowedError' || name === 'SecurityError') setError('ファイルへのアクセスが許可されていません。権限を確認してください。')
      else if (log.stage === '元データ確認' && e instanceof Error && e.message.startsWith('保存データが変わりました')) {
        setStale(true)
        setError('保存データが変わりました。最新の内容で作り直してください。')
      }
      else if (['再取得', 'ファイルを開く', 'ZIP全体の読込', 'ZIP内部の検査'].includes(log.stage)) {
        setError(e instanceof Error && e.message.startsWith('書き出したZIPと一致しません')
          ? '書き出したZIPと一致しません。選んだファイルや破損の有無を確認してください。'
          : '保存したZIPを読み込めませんでした。')
      } else setError(message(e))
    } finally {
      setDiagnostics(log.failures)
      busy.current = null
      setStatus('')
    }
  }

  const preview = <a href="?view=preview">過去のレシートを見る ›</a>
  if (!plan || !session) return <main className="backup"><div>
    <h1>{title}</h1>
    {error ? <p role="alert">{error}</p> : <p>{plan === null ? 'バックアップ対象のレシートがありません。ゴミ箱の中は対象外です。' : '保存内容を確認中…'}</p>}
    {error && <button onClick={() => location.reload()}>読み込み直す</button>}
    {preview}
  </div></main>

  const { data, parts, base } = plan
  const { info } = session
  const index = session.parts.length
  const complete = !status && !error && index === parts.length && session.parts.every(p => p.verified)
  const next = parts[index]

  async function verify(current: Session, i: number, job: Job, log: Diagnostic,
    source: File | FileSystemDirectoryHandle, original?: FileSystemFileHandle) {
    const proof = current.parts[i]
    const update = (state: Pick<RecordPart, 'verified' | 'failed' | 'actualName'>) => remember({
      ...current, parts: current.parts.map((p, j) => j === i ? { ...p, ...state } : p),
    })
    let saved: File
    try {
      if (source instanceof File) {
        await inspectSaved(source, proof, job, log)
        saved = source
      } else saved = await recheck(source, original, proof, job, log, text => {
        setProgress(0)
        setStatus('保存済み ・ 照合中' + text)
      })
      if (updatePlan) {
        const checked = await inspectPart(saved, job.signal, p => {
          setStatus('保存済み ・ ' + p.stage)
          if (p.total) setProgress(Math.floor(100 * (p.done ?? 0) / p.total))
        })
        const m = checked.manifest
        if (checked.hash !== proof.hash || m.setId !== current.info.setId || m.part !== i + 1 ||
            m.totalParts !== parts.length || m.totalCount !== data.receipts.length ||
            JSON.stringify(m.receiptIds) !== JSON.stringify(parts[i].receipts.map(r => r.receiptId))) {
          throw new Error('更新版の内容が一致しません。')
        }
      }
    } catch (e) {
      if (!job.signal.aborted && !(e instanceof DOMException && e.name === 'AbortError')) {
        update({ failed: true })
      }
      throw e
    }
    log.stage = '元データ確認'
    await ensureCurrent(base)
    job.signal.throwIfAborted()
    if (updatePlan && current.parts.length === parts.length && current.parts.every((p, j) => i === j || p.verified)) {
      await recordUpdate(base, current.parts.map(p => p.hash), updatePlan.links, job.signal)
    }
    savedFolders.current.delete(proof.name)
    const live = savedHandle(saved, original)
    if (updatePlan && !live && !(source instanceof File)) {
      // A later read-only retry may have acquired a different handle.
      try { outputs.current.set(proof.hash, await source.getFileHandle(proof.name)) } catch { /* manual only */ }
    }
    if (live) outputs.current.set(proof.hash, live)
    update({ actualName: saved.name, verified: new Date().toISOString(), failed: undefined })
  }

  function check(i: number, source: File | FileSystemDirectoryHandle) {
    void run(i + 1, '内容を照合中', (job, log) => verify(session!, i, job, log, source))
  }

  function write(direct: boolean) {
    void run(index + 1, direct ? 'フォルダーに保存中' : 'ダウンロードの準備中', async (job, log) => {
      let written = false
      let name = filename(info, index + 1)
      let stream: FileSystemWritableFileStream | undefined
      let handle: FileSystemFileHandle | undefined
      try {
        if (direct) {
          folder.current ??= await chooseFolder!.call(window, { mode: 'readwrite', id: 'recisuru-full' })
          job.signal.throwIfAborted()
          log.stage = '元データ確認'
          await ensureCurrent(base)
          const create = async () => {
            log.stage = '同名確認'
            for (const collision of [false, true]) {
              name = filename(info, index + 1, collision)
              try {
                await folder.current!.getFileHandle(name)
                if (collision) throw new Error('同名ファイルがあります。別のフォルダーを選択してください。')
              } catch (e) {
                if (e instanceof DOMException && e.name === 'NotFoundError') break
                throw e
              }
            }
            job.signal.throwIfAborted()
            log.stage = 'ファイル作成'
            handle = await folder.current!.getFileHandle(name, { create: true })
            if ((await handle.getFile()).size !== 0) throw new Error('既存ファイルへの書き込みを中止しました。')
            stream = await handle.createWritable({ mode: 'exclusive' } as FileSystemCreateWritableOptions)
            if ((await handle.getFile()).size !== 0) throw new Error('既存ファイルへの書き込みを中止しました。')
          }
          if (navigator.locks) await navigator.locks.request('recisuru.create', { signal: job.signal }, create)
          else await create()
        }
        log.stage = '元データ確認'
        await ensureCurrent(base)
        log.stage = '書き込み'
        const { proof, blob } = await createArchive(data, next, info, index + 1, job, stream, updatePlan?.expected)
        proof.name = direct ? name : await downloadName(info, index + 1)
        if (updatePlan && blob) {
          setStatus('更新版の全件を照合中')
          await verifyArchive(blob, proof, job)
        }
        log.stage = '元データ確認'
        await ensureCurrent(base)
        job.signal.throwIfAborted()
        log.stage = '書き込み終了'
        if (stream) {
          await stream.close()
          stream = undefined
        } else download(blob!, proof.name)
        const saved = { ...proof, folder: direct ? folder.current!.name : undefined }
        const updated = { ...session!, parts: [...session!.parts, saved] }
        written = true
        remember(updated)
        if (handle && folder.current) {
          savedFolders.current.set(proof.name, folder.current)
          await verify(updated, index, job, log, folder.current, handle)
        }
      } catch (e) {
        if (!written && !job.signal.aborted && !(e instanceof DOMException && e.name === 'AbortError')) {
          setRetrySave(direct ? 'folder' : 'download')
        }
        await stream?.abort().catch(() => {})
        folder.current = null
        throw e
      }
    })
  }

  const checked = session.parts.filter(p => p.verified).length
  const pending = session.parts[workingPart - 1] && !session.parts[workingPart - 1].verified
  const multi = parts.length > 1
  const savedParts = session.parts.map((p, i) => {
    const savedFolder = savedFolders.current.get(p.name)
    const retry = p.failed && savedFolder
    const card = (
      <section key={p.name}>
        <h2>{multi && (i + 1) + '冊目　'}
          {p.verified ? '保存済み ・ 照合済み' : p.folder !== undefined ? '保存済み ・ 未照合' : '保存未確認 ・ 未照合'}</h2>
        {p.folder !== undefined && <p>保存先　{p.folder || '選択したフォルダー'}</p>}
        {p.failed && <strong className="check-failed">照合できませんでした</strong>}
        {!p.verified && !retry && <p>{p.folder === undefined && 'ダウンロード後、'}{p.folder !== undefined && '保存先で'}このファイルを選んでください。</p>}
        <p className="archive-name">{p.actualName ?? p.name}</p>
        {p.verified && <p>照合日時　{new Date(p.verified).toLocaleString('ja-JP')}</p>}
        {retry && <button onClick={() => check(i, retry)}>もう一度照合する</button>}
        {!p.verified && <label className={retry ? 'pick-file secondary' : 'pick-file'}>
          {p.failed && !retry ? 'もう一度照合する' : '保存したZIPを選んで照合'}
          <input type="file" accept=".zip,application/zip" onClick={updatePlan && !nativePicker && 'showOpenFilePicker' in window ? event => {
            event.preventDefault()
            const input = event.currentTarget
            void pickZip(input, files => { if (files[0]) check(i, files[0]) }, () => {
              setNativePicker(true)
              setWarning('別の方法で開きます。もう一度ZIPを選んでください。')
            })
          } : undefined} onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) check(i, file)
          }}/>
        </label>}
      </section>
    )
    return { verified: p.verified, card }
  })

  if (complete && updatePlan) return <main className="backup full-backup"><div className="backup-result">
    <UpdateResult key={info.setId} plan={updatePlan} info={info} saved={session.parts}
      handles={outputs.current} warning={warning} />
  </div></main>
  return <main className="backup full-backup"><div>
    <h1>{title}</h1>
    <section>
      <dl>
        <div><dt>レシート</dt><dd>{data.receipts.length}件</dd></div>
        <div><dt>画像容量</dt><dd>{size(parts.reduce((n, p) => n + p.bytes, 0))}</dd></div>
        <div><dt>分冊数</dt><dd>{parts.length}冊</dd></div>
      </dl>
      {multi && <p>全{parts.length}冊を保管してください。照合済み {checked} / {parts.length}冊</p>}
      {updatePlan ? <>
        <h2>{updatePlan.changed.length}件を差し替え、{data.receipts.length - updatePlan.changed.length}件はそのまま</h2>
        <p>元のZIPは更新後に残すか選べます。</p>
        <details><summary>差し替えるレシート</summary>
          {updatePlan.changed.map(r => <p key={r.receiptId}>{r.purchaseDate ?? '購入日未入力'}　{r.merchant || '店舗名未入力'}
           　{r.totalYen === null ? '金額未入力' : r.totalYen.toLocaleString('ja-JP') + '円'}</p>)}
        </details>
        <p className="archive-name">更新元　{updatePlan.name}</p>
      </> : <p>ゴミ箱は対象外です。元のレシートは残ります。</p>}
    </section>
    <div className="backup-result" ref={result} aria-live="polite">
      {status && <section role="status">
        <b>{multi && workingPart + '冊目 ・ '}{status}</b>
        <progress aria-label={status} value={progress || undefined} max="100"/>
        {progress > 0 && <span>{progress}%</span>} <Elapsed />
        <button className="secondary" onClick={() => busy.current?.abort()}>中止</button>
      </section>}
      {error && <section role="alert">
        {retrySave && !stale && <h2>保存できませんでした</h2>}
        <strong>{error}</strong>
        {!stale && <p>{pending ? '保存済みのZIPで照合してください。' : '保存先を選び直してください。'}</p>}
        {stale && <button onClick={() => location.reload()}>最新の内容を読み込む</button>}
      </section>}
      {warning && <p>{warning}</p>}
      {complete && !updatePlan && <section className="verified">
        <h2>バックアップ完了</h2>
        <p>全{data.receipts.length}件の内容を照合済み</p>
        <p>Google Driveへの同期は未確認です。</p>
      </section>}
    </div>
    {!status && !stale && <>
      {savedParts.map(({ verified, card }) => !verified && card)}
      {next && <section>
        <h2>{multi && (index + 1) + '冊目の'}保存先</h2>
        {chooseFolder && <>
          <button onClick={() => write(true)}>{retrySave === 'folder' ? 'もう一度保存する' : folder.current ? folder.current.name + ' に保存' : 'フォルダーを選んで保存'}</button>
          <p>保存後に自動で照合します。</p>
          {folder.current && <button onClick={() => { folder.current = null; write(true) }}>別のフォルダーを選ぶ</button>}
        </>}
        <button onClick={() => write(false)}>{retrySave === 'download' ? 'もう一度保存する' : 'ZIPをダウンロード'}</button>
        <p>{chooseFolder ? 'Google Driveを選べないときは、ダウンロード後にアップロードできます。' : '保存したZIPをGoogle Driveにもアップロードできます。'}</p>
        <p>暗号化されないため、共有先にご注意ください。</p>
      </section>}
      {savedParts.map(({ verified, card }) => verified && card)}
    </>}
    {!status && <details><summary>バックアップの詳細</summary>
      {index > 0 && <p>作成開始　{new Date(info.createdAt).toLocaleString('ja-JP')}</p>}
      <p>元画像・補正画像・編集情報・購入情報を含む無圧縮ZIP</p>
      <p>作成元　{location.origin}</p>
      {session.parts.map((p, i) => <p key={p.name}>{i + 1}冊目　{p.count}件・画像{p.images}枚・{size(p.size)}</p>)}
      {index > 0 && <button onClick={() => {
        if (!complete && !confirm('今の照合用の控えを切り替えます。新しく全件分を作りますか？')) return
        folder.current = null
        setError('')
        setDiagnostics([])
        savedFolders.current.clear()
        setRetrySave(undefined)
        setSession(start(plan, updatePlan?.nextGeneration))
        window.scrollTo(0, 0)
      }}>{complete ? '新しくバックアップする' : '全件を最初からやり直す'}</button>}
      {diagnostics.map((entry, i) => <p key={i}>{entry}</p>)}
    </details>}
    {!status && preview}
  </div></main>
}
