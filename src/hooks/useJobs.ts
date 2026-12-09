import { useCallback, useEffect, useRef, useState } from 'react'
import { defaultDimensionSettings } from '../core/dimensions'
import { newId } from '../core/id'
import { updateDimensions, updateJd } from '../core/lifecycle'
import type { DimensionSetting, Job } from '../core/types'
import { errorMessage, useBackend } from './useBackend'

export interface JobsState {
  jobs: Job[]
  loading: boolean
  error: string | null
  createJob(title: string): Promise<Job>
  saveJd(job: Job, jd: string): Promise<Job>
  saveDimensions(job: Job, dims: DimensionSetting[]): Promise<Job>
  removeJob(id: string): Promise<void>
}

/**
 * The job list. Edits show up at once and are written to storage one at a time in call order,
 * so a slow save never lets a later edit be overwritten by an earlier one. If a save fails the
 * list is reloaded from storage and the error is thrown to the caller.
 */
export function useJobs(): JobsState {
  const { storage } = useBackend()
  const [jobs, setJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef<Job[]>([])
  const writes = useRef<Promise<unknown>>(Promise.resolve())

  const commit = useCallback((next: Job[]) => {
    latest.current = next
    setJobs(next)
  }, [])

  useEffect(() => {
    let alive = true
    storage.listJobs().then(
      (rows) => {
        if (!alive) return
        commit(rows)
        setLoading(false)
      },
      (e: unknown) => {
        if (!alive) return
        setError(errorMessage(e))
        setLoading(false)
      },
    )
    return () => {
      alive = false
    }
  }, [storage, commit])

  const write = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = writes.current.then(task)
    writes.current = run.catch(() => undefined)
    return run
  }, [])

  const edit = useCallback(
    async (job: Job, change: (current: Job) => Job): Promise<Job> => {
      // Build on the newest version of the job, not on the copy the caller happens to hold.
      const current = latest.current.find((j) => j.id === job.id)
      if (!current) throw new Error('岗位不存在或已被删除')
      const next = change(current)
      if (next === current) return current
      commit(latest.current.map((j) => (j.id === next.id ? next : j)))
      try {
        await write(() => storage.saveJob(next))
      } catch (e) {
        try {
          commit(await storage.listJobs())
        } catch {
          // Storage is unreachable: keep what is on screen and report the original failure.
        }
        throw e
      }
      return next
    },
    [storage, commit, write],
  )

  const createJob = useCallback(
    async (title: string): Promise<Job> => {
      const now = Date.now()
      const job: Job = {
        id: newId(),
        title: title.trim() || '未命名岗位',
        jd: '',
        jdVersion: 1,
        dimensions: defaultDimensionSettings(),
        createdAt: now,
        updatedAt: now,
      }
      await write(() => storage.saveJob(job))
      commit([job, ...latest.current])
      return job
    },
    [storage, commit, write],
  )

  const saveJd = useCallback((job: Job, jd: string) => edit(job, (current) => updateJd(current, jd)), [edit])

  const saveDimensions = useCallback(
    (job: Job, dims: DimensionSetting[]) => edit(job, (current) => updateDimensions(current, dims)),
    [edit],
  )

  const removeJob = useCallback(
    async (id: string): Promise<void> => {
      await write(() => storage.deleteJob(id))
      commit(latest.current.filter((j) => j.id !== id))
    },
    [storage, commit, write],
  )

  return { jobs, loading, error, createJob, saveJd, saveDimensions, removeJob }
}
