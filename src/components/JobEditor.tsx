import { useState } from 'react'
import { errorMessage } from '../hooks/useBackend'
import type { Job } from '../core/types'

export interface JobEditorProps {
  job: Job
  /** Save the JD and return the saved job. Rejects if storage fails. */
  onSaveJd(jd: string): Promise<Job>
}

/** The JD box. Mount it with `key={job.id}` so each job starts from its own text. */
export function JobEditor({ job, onSaveJd }: JobEditorProps) {
  const [draft, setDraft] = useState(job.jd)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const dirty = draft !== job.jd

  async function save() {
    // Nothing changed: say so instead of doing a pointless write. A grey button that cannot be
    // pressed leaves people wondering whether the tool is broken, which is what happened here.
    if (!dirty) {
      setMessage({ kind: 'ok', text: 'JD 没有改动，无需保存' })
      return
    }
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
    <section className="panel" aria-label="岗位 JD">
      <div className="panel-head">
        <h3>
          岗位：{job.title} <span className="tag">JD v{job.jdVersion}</span>
        </h3>
        <button type="button" className="btn sm primary" disabled={busy} onClick={save}>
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
      {message ? (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'err-text' : 'hint'}>
          {message.text}
        </p>
      ) : (
        !dirty && <p className="hint">当前文本与已保存的 JD 一致，改动后保存才会生效。</p>
      )}
    </section>
  )
}
