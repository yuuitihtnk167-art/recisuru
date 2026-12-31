import Elapsed from './Elapsed'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { back, useProtection } from '../app/navigation'
import { japanTime, type SetInfo } from './archive'
import { removeOriginals, stages, type Step, type Removal, type Verified } from './retire'
import type { UpdatePlan } from './update'

export default function UpdateResult({ plan, info, saved, handles, warning }: {
  plan: UpdatePlan; info: SetInfo; saved: Verified[]; handles: Map<string, FileSystemFileHandle>
  warning: string
}) {
  const key = 'recisuru.retire.' + info.setId
  const [outcome, setOutcome] = useState<Removal | undefined>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return undefined }
  })
  const [step, setStep] = useState<Step>()
  const [working, setWorking] = useState(false)
  const task = useRef<AbortController | null>(null)
  useProtection(false, working)
  useLayoutEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [])
  useEffect(() => () => task.current?.abort(), [])
  function finish(result: Removal) {
    setOutcome(result)
    try { localStorage.setItem(key, JSON.stringify(result)) } catch { /* No automatic retry. */ }
  }
  async function remove() {
    if (task.current || outcome) return
    task.current = new AbortController()
    setWorking(true)
    try {
      finish(await removeOriginals(plan.originals, saved, handles, info.setId, task.current.signal, (current, removed) => {
        setStep(current)
        // A navigation or process exit after dispatch leaves an unknown outcome.
        if (current.stage === 'remove' || current.stage === 'confirm') {
          const pending: Removal = { reason: 'unknown', removed, step: current }
          try { localStorage.setItem(key, JSON.stringify(pending)) } catch { /* no automatic retries */ }
        }
      }))
    } finally { setWorking(false) }
  }
  const names = plan.originals.map(o => o.file.name)
  const after = saved.map(p => p.actualName ?? p.name)
  const ambiguous = names.some(n => after.includes(n)) || new Set(names).size !== names.length
  const uncertain = outcome?.reason === 'unknown' || outcome?.reason === 'failed'
  const kept = outcome?.reason === 'cancelled'
  const done = outcome?.reason === 'done'
  const label = done ? '削除完了' : kept ? '残しました' :
    uncertain ? '削除結果を確認できませんでした' : '削除できませんでした'
  const target = outcome?.step
  return <section className="update-result">
    <h1>バックアップを更新しました</h1>
    <dl>
      <div><dt>保存件数</dt><dd>{info.totalCount}件</dd></div>
      <div><dt>照合結果</dt><dd className="checked">全{saved.length}冊 照合済み</dd></div>
    </dl>
    {working && step ? <div role="status" className="retire-progress">
      <strong>{stages[step.stage]}中…</strong>
      <progress aria-label={stages[step.stage]} />
      <div>{step.part} / {step.total}冊{step.attempt && step.attempt > 1 ? ' ・ 再確認 ' + (step.attempt - 1) + '回目' : ''} <Elapsed /></div>
    </div> : !outcome ? <>
      <p><strong>更新前のバックアップを削除しますか？</strong></p>
      <p>更新前の全{names.length}冊が対象です。元に戻せない場合があります。</p>
      <button className="remove-old" onClick={remove}>削除する</button>
      <button className="secondary" onClick={() => finish({ reason: 'cancelled', removed: 0 })}>残しておく</button>
    </> : <div role="status" className="retire-result">
      <div>更新前のバックアップ</div>
      <strong className={done ? 'checked' : ''}>{label}</strong>
      {!done && !kept && <>
        {names.length > 1 && <p>削除を確認できたのは{names.length}冊中{outcome.removed}冊です。</p>}
        {uncertain ? <p>反映に時間がかかることがあります。しばらくしてから保存先の状態を確認してください。自動で再削除はしません。</p> :
          outcome.reason !== 'manual' || ambiguous ?
            <p>削除せずに保存先の更新前後のZIPを確認してください。</p> :
            <p>更新版が開けることを確認し、「詳細を見る」の旧版だけを保存先で手動で削除してください。</p>}
      </>}
    </div>}
    {!working && <button onClick={() => back(true)}>ホームに戻る</button>}
    <details>
      <summary>詳細を見る</summary>
      <p>更新日時　{japanTime(info.createdAt)}（日本時間）</p>
      <p>差し替え　{plan.changed.length}件</p>
      {target && !done && <p>{target.part}冊目の{stages[target.stage]}で
        {outcome?.timedOut ? '応答がないため、待機を終了しました。' : '処理を停止しました。'}</p>}
      <p>更新前</p>
      {names.map((n, i) => <div key={i} className="archive-name">
        {outcome && (i < outcome.removed ? '削除済み' : uncertain && i === outcome.removed ? '結果未確認' : '未削除')}
        {outcome && ' ・ '}{n}
      </div>)}
      <p>更新後</p>
      {saved.map((p, i) => <div key={i}>
        <div className="archive-name">{after[i]}</div>
        {p.verified && <div>照合日時　{japanTime(p.verified)}（日本時間）</div>}
      </div>)}
      <p>Google Driveへの同期は未確認です。</p>
      {warning && <p>{warning}</p>}
    </details>
  </section>
}
