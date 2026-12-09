import type { Backend } from '../adapters/types'
import { isAbortError } from './abort'
import { hasScoringWork, needsScoring } from './lifecycle'
import { LeaseLostError, clearLease, scoreCandidate } from './scoring'
import type { Candidate, Job } from './types'

export const DEFAULT_CONCURRENCY = 2
/** How long a claimed candidate stays reserved. After this a colleague may take it over. */
export const DEFAULT_LEASE_MS = 300_000

export interface ScoringQueueOptions {
  userId: string
  concurrency?: number
  leaseMs?: number
  now?: () => number
  /** Called with every state the queue writes for a candidate: claimed, finished, failed or put back. */
  onUpdate: (candidate: Candidate) => void
  /** Called when storage fails for a candidate. A model failure is not an error here: it ends as `failed`. */
  onError?: (error: unknown, candidateId: string) => void
}

export interface ScoringQueue {
  /** Queue candidates of `job`. Ones nobody needs to score, or a colleague holds, are skipped when their turn comes. */
  enqueue(candidateIds: string[], job: Job): void
  /** Resolves when nothing is queued or in flight. */
  idle(): Promise<void>
  /**
   * Drop one candidate: take it out of the line, or abort its model call and put it back as it
   * was. Resolves once the queue will no longer write to it, so the caller may delete it.
   */
  cancel(candidateId: string): Promise<void>
  /** Drop what is queued, abort what is in flight and put those candidates back as they were. */
  stop(): void
  /** Candidates queued or in flight. */
  pending(): number
}

interface Item {
  id: string
  jobId: string
}

/**
 * A scoring queue for one job. Each candidate is claimed through a lease first, so several
 * colleagues can run a queue on the same job without scoring anyone twice.
 */
export function createScoringQueue(backend: Backend, opts: ScoringQueueOptions): ScoringQueue {
  const { userId, onUpdate, onError } = opts
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? DEFAULT_CONCURRENCY))
  const leaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS
  const now = opts.now ?? Date.now
  const { storage } = backend

  // The newest job object wins: a JD edited while candidates wait is what they are scored against.
  const latestJob = new Map<string, Job>()
  const waiting: Item[] = []
  const running = new Map<string, { controller: AbortController; finished: Promise<void> }>()
  // Enqueued again while being scored: look at it once more when the current run ends.
  const again = new Set<string>()
  let idleWaiters: Array<() => void> = []
  let stopped = false

  const pending = () => waiting.length + running.size

  function settleIdle(): void {
    if (pending() > 0) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const resolve of waiters) resolve()
  }

  /**
   * Put the candidate back as it was before the claim, but only while the lease is still mine:
   * after a takeover the candidate belongs to the new owner and must be left alone. Best effort:
   * an unreleased lease expires by itself anyway.
   */
  async function release(before: Candidate, at: number): Promise<void> {
    try {
      if (await storage.saveIfLeased(before, userId, at)) onUpdate(before)
    } catch {
      // Nothing more to do: another member can take the candidate over when the lease runs out.
    }
  }

  /** The lease was lost: show whatever the candidate looks like now (the colleague's result), if it still exists. */
  async function showCurrent(id: string): Promise<void> {
    try {
      const now = await storage.getCandidate(id)
      if (now) onUpdate(now)
    } catch {
      // The next load shows it.
    }
  }

  async function handle(item: Item, signal: AbortSignal): Promise<void> {
    const job = latestJob.get(item.jobId)
    if (!job || signal.aborted) return
    const current = await storage.getCandidate(item.id)
    if (!current || !needsScoring(current, job, now(), leaseMs)) return

    const at = now()
    if (!(await storage.claimCandidate(item.id, userId, at, at - leaseMs))) return

    // The lease is mine. Read again: a colleague may have finished this one since I looked.
    const fresh = await storage.getCandidate(item.id)
    if (!fresh) return
    const before = clearLease(fresh)
    let restore: Candidate | undefined = before
    try {
      if (signal.aborted || !hasScoringWork(fresh, job)) {
        if (!(await storage.saveIfLeased(before, userId, at))) throw new LeaseLostError()
        restore = undefined
        onUpdate(before)
        return
      }
      const claimed: Candidate = { ...fresh, status: 'scoring', scoringBy: userId, scoringStartedAt: at }
      if (!(await storage.saveIfLeased(claimed, userId, at))) throw new LeaseLostError()
      onUpdate(claimed)
      const result = await scoreCandidate(claimed, job, backend, { signal })
      restore = undefined
      onUpdate(result)
    } catch (error) {
      if (error instanceof LeaseLostError) {
        await showCurrent(item.id)
        return
      }
      if (restore) await release(restore, at)
      throw error
    }
  }

  async function run(item: Item, signal: AbortSignal): Promise<void> {
    try {
      await handle(item, signal)
    } catch (error) {
      if (isAbortError(error)) return
      try {
        onError?.(error, item.id)
      } catch {
        // A failing error handler must not take the queue down with it.
      }
    }
  }

  function pump(): void {
    while (!stopped && running.size < concurrency && waiting.length > 0) {
      const item = waiting.shift()!
      const controller = new AbortController()
      const finished = run(item, controller.signal).then(() => {
        running.delete(item.id)
        if (again.delete(item.id) && !stopped) waiting.push(item)
        pump()
        settleIdle()
      })
      running.set(item.id, { controller, finished })
    }
  }

  return {
    enqueue(candidateIds, job) {
      if (stopped) return
      latestJob.set(job.id, job)
      for (const id of candidateIds) {
        if (waiting.some((w) => w.id === id)) continue
        if (running.has(id)) again.add(id)
        else waiting.push({ id, jobId: job.id })
      }
      pump()
    },

    idle() {
      if (pending() === 0) return Promise.resolve()
      return new Promise<void>((resolve) => void idleWaiters.push(resolve))
    },

    async cancel(candidateId) {
      again.delete(candidateId)
      const at = waiting.findIndex((w) => w.id === candidateId)
      if (at >= 0) waiting.splice(at, 1)
      const inFlight = running.get(candidateId)
      if (inFlight) {
        inFlight.controller.abort()
        await inFlight.finished
      }
      settleIdle()
    },

    stop() {
      stopped = true
      waiting.length = 0
      again.clear()
      for (const { controller } of running.values()) controller.abort()
      settleIdle()
    },

    pending,
  }
}
