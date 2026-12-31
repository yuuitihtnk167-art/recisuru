import Elapsed from './Elapsed'
import { pickZip } from './retire'
import { useEffect, useRef, useState } from 'react'
import { useProtection } from '../app/navigation'
import Backup from './Backup'
import { prepareUpdate, type UpdatePlan } from './update'

export default function Update() {
  const [plan, setPlan] = useState<UpdatePlan>()
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [nativePicker, setNativePicker] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const busy = useRef<AbortController | null>(null)
  useProtection(false, !!status)
  useEffect(() => () => busy.current?.abort(), [])

  async function choose(files: File[]) {
    if (!files.length || busy.current) return
    const controller = new AbortController()
    busy.current = controller
    setError('')
    setStatus('元のZIPを確認中')
    try {
      const next = await prepareUpdate(files, controller.signal, setStatus)
      controller.signal.throwIfAborted()
      setPlan(next)
    } catch (e) {
      setError(controller.signal.aborted ? '確認を中止しました。' :
        e instanceof Error && /[一-龥]/.test(e.message) ? e.message :
          'ZIPを読み込めません。破損していない元のファイルを選んでください。')
    } finally {
      busy.current = null
      setStatus('')
    }
  }

  if (plan) return <Backup updatePlan={plan} />
  return <main className="backup preview"><div>
    <h1>元のバックアップを更新する</h1>
    <section>
      <p>修正した分だけを差し替え、新しいZIPに保存します。元のZIPは更新後に残すか選べます。</p>
      {status ? <>
        <p role="status">{status} <Elapsed /></p>
        <progress aria-label="元のZIPを確認中" />
        <button onClick={() => busy.current?.abort()}>中止</button>
      </> : <>
        <button onClick={() => nativePicker ? picker.current?.click() : picker.current && void pickZip(picker.current, choose, () => {
          setNativePicker(true)
          setError('別の方法で開きます。もう一度ZIPを選んでください。')
        })}>元のZIPを選ぶ</button>
        <p>複数冊に分かれている場合は全冊を選んでください。</p>
      </>}
      <input hidden multiple type="file" ref={picker} aria-label="更新元のバックアップZIP"
        accept=".zip,application/zip" onChange={event => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void choose(files)
        }} />
      {error && <p role="alert">{error}</p>}
    </section>
  </div></main>
}
