import { useState } from 'react'
import { errorMessage } from '../hooks/useBackend'
import type { Job } from '../core/types'

export interface JobEditorProps {
  job: Job
  /** Candidates scored against an older JD. */
  staleCount: number
  /** Save the JD and return the saved job. Rejects if storage fails. */
  onSaveJd(jd: string): Promise<Job>
  onRescore(): void
}

/** The JD box. Mount it with `key={job.id}` so each job starts from its own text. */
export function JobEditor({ job, staleCount, onSaveJd, onRescore }: JobEditorProps) {
  const [draft, setDraft] = useState(job.jd)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const dirty = draft !== job.jd

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      const saved = await onSaveJd(draft)
      setMessage({ kind: 'ok', text: saved.jdVersion === job.jdVersion ? 'JD 没有实质变化，无需重评' : 'JD 已保存' })
    } catch (e) {
      setMessage({ kind: 'error', text: `保存失败：${errorMessage(e)}` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className="panel" aria-label="岗位 JD">
        <div className="panel-head">
          <h3>
            岗位：{job.title} <span className="tag">JD v{job.jdVersion}</span>
          </h3>
          <button type="button" className="btn sm primary" disabled={!dirty || busy} onClick={save}>
            保存 JD
          </button>
        </div>
        <textarea
          aria-label="岗位 JD"
          placeholder="在这里粘贴岗位 JD。大模型会按这份 JD 给每位候选人打分。"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            setMessage(null)
          }}
        />
        {message && (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'err-text' : 'hint'}>
            {message.text}
          </p>
        )}
      </section>
      {staleCount > 0 && (
        <div className="banner">
          <span>JD 已修改，{staleCount} 位候选人待重评</span>
          <button type="button" className="btn sm primary" onClick={onRescore}>
            重新评分
          </button>
        </div>
      )}
    </>
  )
}
