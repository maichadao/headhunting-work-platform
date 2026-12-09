import { useState, type FormEvent } from 'react'
import { errorMessage } from '../hooks/useBackend'
import type { Job } from '../core/types'

export interface JobListProps {
  jobs: Job[]
  selectedId: string | null
  /** Candidate count of the selected job (the others are not loaded). */
  selectedCount: number
  onSelect(id: string): void
  /** Create the job. The caller selects it. Rejects if storage fails. */
  onCreate(title: string): Promise<void>
}

export function JobList({ jobs, selectedId, selectedCount, onSelect, onCreate }: JobListProps) {
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onCreate(title)
      setAdding(false)
      setTitle('')
    } catch (e) {
      setError(`创建失败：${errorMessage(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <nav className="sidebar" aria-label="岗位列表">
      <h2>岗位</h2>
      {jobs.map((job) => (
        <button
          key={job.id}
          type="button"
          className={job.id === selectedId ? 'job on' : 'job'}
          aria-current={job.id === selectedId ? 'true' : undefined}
          onClick={() => onSelect(job.id)}
        >
          {job.title}
          {job.id === selectedId && <small>{selectedCount} 位候选人</small>}
        </button>
      ))}
      {adding ? (
        <form className="new-job-form" onSubmit={submit}>
          <input
            aria-label="岗位名称"
            placeholder="例如：高级财务分析师"
            value={title}
            autoFocus
            maxLength={60}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div>
            <button type="submit" className="btn sm primary" disabled={busy}>
              创建
            </button>{' '}
            <button type="button" className="btn sm" disabled={busy} onClick={() => setAdding(false)}>
              取消
            </button>
          </div>
          {error && <p role="alert" className="err-text">{error}</p>}
        </form>
      ) : (
        <button type="button" className="new-job" onClick={() => setAdding(true)}>
          + 新建岗位
        </button>
      )}
    </nav>
  )
}
