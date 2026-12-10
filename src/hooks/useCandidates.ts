import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppUser } from '../adapters/types'
import { IngestError, ingestFiles } from '../core/ingest'
import { addLibraryToJob, missingFromJob } from '../core/library'
import { needsScoring, reopenFailed } from '../core/lifecycle'
import { createScoringQueue, DEFAULT_LEASE_MS, type ScoringQueue } from '../core/queue'
import { rankCandidates, type RankedCandidate } from '../core/rank'
import type { Candidate, Job, Resume } from '../core/types'
import { errorMessage, useBackend } from './useBackend'

const HIGHLIGHT_MS = 3000
const NO_CANDIDATES: Candidate[] = []
const NO_RESUMES: Resume[] = []
const NO_IDS: ReadonlySet<string> = new Set()

export interface CandidatesState {
  /** Everyone in the job, best first. Only finished, complete candidates are ranked. */
  ranked: RankedCandidate[]
  loading: boolean
  /** The last background failure (storage, or a queue that could not read a candidate). */
  error: string | null
  /** Add resumes. Rejects if the files could not be stored. `skipped` lists names already in the job. */
  upload(files: File[]): Promise<{ skipped: string[] }>
  /** How many people the shared library holds, whatever job they were uploaded for. */
  libraryCount: number
  /** Library people this job has no working row for: scoring them needs no new upload. */
  unscoredCount: number
  /** Score everyone in the library this job has not scored yet. Uploads nothing. */
  addFromLibrary(): Promise<void>
  /** Score again every candidate that waits for it, including those marked 待重评 by a JD edit. */
  rescoreAll(): void
  /** Score a failed candidate again. */
  retry(id: string): void
  /** Stop scoring the candidate, then delete it and its file. Rejects if storage refuses. */
  remove(id: string): Promise<void>
  /** `total` is the number queued in this batch, `done` how many of them finished. 0/0 when idle. */
  progress: { done: number; total: number }
  /** Candidates that finished scoring a moment ago. */
  highlightIds: ReadonlySet<string>
}

interface Session {
  queue: ScoringQueue
  jobId: string
}

/**
 * Work the queue should pick up without being asked. A finished candidate scored against an
 * older JD is left alone: it shows as 待重评 until the user presses 重新评分.
 */
function wantsAutoScoring(c: Candidate, job: Job, now: number): boolean {
  if (c.status === 'done' && c.scoredJdVersion !== job.jdVersion) return false
  return needsScoring(c, job, now, DEFAULT_LEASE_MS)
}

/**
 * The candidates of one job, their scoring queue, and the ranking. Opening a job queues
 * whatever is unfinished, so the next colleague to open it carries on. Changing weights only
 * re-sorts; the model is called again only for a new dimension or an explicit rescore.
 */
export function useCandidates(job: Job | null, user: AppUser): CandidatesState {
  const backend = useBackend()
  const { storage } = backend
  const jobId = job?.id ?? null
  const userId = user.id

  const [loaded, setLoaded] = useState<{ jobId: string; rows: Candidate[] } | null>(null)
  const [library, setLibrary] = useState<Resume[]>(NO_RESUMES)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [highlightIds, setHighlightIds] = useState<ReadonlySet<string>>(NO_IDS)

  // Latest values for callbacks that run outside render.
  const jobRef = useRef(job)
  const rowsRef = useRef<Candidate[]>(NO_CANDIDATES)
  const libraryRef = useRef<Resume[]>(NO_RESUMES)
  const readyJobId = useRef<string | null>(null)
  const session = useRef<Session | null>(null)
  const batch = useRef({ total: new Set<string>(), finished: new Set<string>() })
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const uploads = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    jobRef.current = job
  }, [job])

  const commit = useCallback((rows: Candidate[]) => {
    const s = session.current
    if (!s) return
    rowsRef.current = rows
    setLoaded({ jobId: s.jobId, rows })
  }, [])

  /** The library is shared by every job, so it is re-read whenever a job's own list changes. */
  const refreshLibrary = useCallback(async (): Promise<Resume[]> => {
    const resumes = await storage.listResumes()
    libraryRef.current = resumes
    setLibrary(resumes)
    return resumes
  }, [storage])

  const upsert = useCallback(
    (c: Candidate) => {
      const rows = rowsRef.current
      const at = rows.findIndex((r) => r.id === c.id)
      commit(at < 0 ? [...rows, c] : rows.map((r, i) => (i === at ? c : r)))
    },
    [commit],
  )

  const publishProgress = useCallback(() => {
    const { total, finished } = batch.current
    setProgress((p) => (p.total === total.size && p.done === finished.size ? p : { done: finished.size, total: total.size }))
  }, [])

  const enqueue = useCallback(
    (ids: string[]) => {
      const s = session.current
      const j = jobRef.current
      if (!s || !j || s.jobId !== j.id) return
      s.queue.enqueue(ids, j) // also hands the queue the newest job, even with nothing to add
      if (ids.length === 0) return
      for (const id of ids) batch.current.total.add(id)
      publishProgress()
      void s.queue.idle().then(() => {
        if (session.current !== s || s.queue.pending() > 0) return
        batch.current = { total: new Set(), finished: new Set() }
        publishProgress()
      })
    },
    [publishProgress],
  )

  const highlight = useCallback((id: string) => {
    setHighlightIds((prev) => new Set(prev).add(id))
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      setHighlightIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }, HIGHLIGHT_MS)
    timers.current.add(timer)
  }, [])

  // One queue per opened job. Leaving the job stops it; its in-flight candidates are put back.
  useEffect(() => {
    rowsRef.current = NO_CANDIDATES
    readyJobId.current = null
    batch.current = { total: new Set(), finished: new Set() }
    setLoaded(null)
    setProgress({ done: 0, total: 0 })
    setHighlightIds(NO_IDS)
    setError(null)
    if (!jobId) return

    let alive = true
    const queue = createScoringQueue(backend, {
      userId,
      onUpdate: (c) => {
        if (!alive) return
        const before = rowsRef.current.find((r) => r.id === c.id)
        upsert(c)
        if ((c.status === 'done' || c.status === 'failed') && batch.current.total.has(c.id)) {
          batch.current.finished.add(c.id)
          publishProgress()
        }
        if (before?.status === 'scoring' && c.status === 'done') highlight(c.id)
      },
      onError: (e) => {
        if (alive) setError(errorMessage(e))
      },
    })
    const mine: Session = { queue, jobId }
    session.current = mine

    Promise.all([storage.listCandidates(jobId), storage.listResumes()]).then(
      ([rows, resumes]) => {
        if (!alive) return
        readyJobId.current = jobId
        libraryRef.current = resumes
        setLibrary(resumes)
        commit(rows) // the effect below then queues what is unfinished
      },
      (e: unknown) => {
        if (alive) setError(errorMessage(e))
      },
    )

    const pendingTimers = timers.current
    return () => {
      alive = false
      queue.stop()
      if (session.current === mine) session.current = null
      for (const timer of pendingTimers) clearTimeout(timer)
      pendingTimers.clear()
    }
  }, [backend, storage, jobId, userId, upsert, commit, publishProgress, highlight])

  // After loading, and whenever the job changes (a dimension was ticked, the JD was edited).
  const loadedJobId = loaded?.jobId ?? null
  useEffect(() => {
    if (!job || loadedJobId !== job.id) return
    const now = Date.now()
    enqueue(rowsRef.current.filter((c) => wantsAutoScoring(c, job, now)).map((c) => c.id))
  }, [job, loadedJobId, enqueue])

  const upload = useCallback(
    (files: File[]): Promise<{ skipped: string[] }> => {
      // One upload at a time: two overlapping ones would both miss each other's new names.
      const run = uploads.current.then(async () => {
        const s = session.current
        const j = jobRef.current
        if (!s || !j || s.jobId !== j.id) return { skipped: [] }
        if (readyJobId.current !== j.id) throw new Error('候选人列表还在加载，请稍后再上传')
        const show = (created: Candidate[]) => {
          if (session.current !== s) return
          commit([...rowsRef.current, ...created])
          enqueue(created.filter((c) => c.status === 'scoring').map((c) => c.id))
          void refreshLibrary().catch(() => undefined)
        }
        try {
          const { created, skipped } = await ingestFiles(files, j, backend, userId)
          show(created)
          return { skipped: skipped.map((f) => f.fileName) }
        } catch (error) {
          // Candidates saved before the failure exist in storage: show and queue them, then tell the user the rest.
          if (error instanceof IngestError) {
            show(error.created)
            const left = error.notProcessed.length
            throw new Error(`${error.message}（已保存 ${error.created.length} 份，未处理 ${left} 份：${error.notProcessed.join('、')}，请稍后重新上传）`)
          }
          throw error
        }
      })
      uploads.current = run.catch(() => undefined)
      return run
    },
    [backend, userId, commit, enqueue, refreshLibrary],
  )

  const addFromLibrary = useCallback(async (): Promise<void> => {
    const s = session.current
    const j = jobRef.current
    if (!s || !j) return
    const created = await addLibraryToJob(j, libraryRef.current, backend)
    if (session.current !== s || created.length === 0) return
    commit([...rowsRef.current, ...created])
    enqueue(created.map((c) => c.id))
  }, [backend, commit, enqueue])

  const rescoreAll = useCallback(() => {
    const j = jobRef.current
    if (!j) return
    const now = Date.now()
    enqueue(rowsRef.current.filter((c) => needsScoring(c, j, now, DEFAULT_LEASE_MS)).map((c) => c.id))
  }, [enqueue])

  const retry = useCallback(
    (id: string) => {
      const s = session.current
      const c = rowsRef.current.find((r) => r.id === id)
      if (!s || !c || c.status !== 'failed') return
      upsert({ ...c, status: 'scoring' })
      reopenFailed(storage, id, userId, DEFAULT_LEASE_MS).then(
        (result) => {
          if (session.current !== s) return
          if (result.kind === 'queued') enqueue([id])
          // Not ours to retry: show what the store holds (a colleague's result, or nothing if it was deleted).
          else if (result.candidate) upsert(result.candidate)
          else commit(rowsRef.current.filter((r) => r.id !== id))
        },
        (e: unknown) => {
          if (session.current !== s) return
          upsert(c)
          setError(errorMessage(e))
        },
      )
    },
    [storage, userId, upsert, commit, enqueue],
  )

  const remove = useCallback(
    async (id: string): Promise<void> => {
      const s = session.current
      await s?.queue.cancel(id)
      await storage.deleteCandidate(id)
      batch.current.total.delete(id)
      batch.current.finished.delete(id)
      if (session.current === s) commit(rowsRef.current.filter((r) => r.id !== id))
      publishProgress()
    },
    [storage, commit, publishProgress],
  )

  const rows = loaded && loaded.jobId === jobId ? loaded.rows : NO_CANDIDATES
  const ranked = useMemo(() => (job ? rankCandidates(rows, job) : []), [rows, job])

  return {
    ranked,
    loading: jobId !== null && loadedJobId !== jobId,
    error,
    upload,
    libraryCount: library.length,
    unscoredCount: job ? missingFromJob(library, rows).length : 0,
    addFromLibrary,
    rescoreAll,
    retry,
    remove,
    progress,
    highlightIds,
  }
}
