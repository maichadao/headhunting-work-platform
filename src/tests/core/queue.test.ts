import 'fake-indexeddb/auto'
import { abortError } from '../../core/abort'
import { createScoringQueue } from '../../core/queue'
import type { Candidate } from '../../core/types'
import type { Backend, LLMClient } from '../../adapters/types'
import { dimsEnabled, makeCandidate, makeJob, okScore } from '../helpers/factories'
import { makeBackend, requestedDimensions, until, validReply } from '../helpers/backend'

const LEASE = 300_000
const NOW = 50_000_000

const job = makeJob({ id: 'job-q', jdVersion: 1, dimensions: dimsEnabled(['education', 'skills']) })

async function seed(backend: Backend, count: number, over: Partial<Candidate> = {}): Promise<Candidate[]> {
  const out: Candidate[] = []
  for (let i = 0; i < count; i++) {
    const c = makeCandidate({ jobId: job.id, status: 'scoring', resumeText: `林晓雯\n使用 Excel 做财务分析 ${i}`, ...over })
    await backend.storage.saveCandidate(c)
    out.push(c)
  }
  return out
}

/** An LLM that holds every call open until released, and tracks how many are in flight. */
function gatedLlm() {
  let inFlight = 0
  let maxInFlight = 0
  let total = 0
  const waiting: Array<() => void> = []
  const llm: LLMClient = {
    complete: async (_s, user, opts) => {
      total++
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        await new Promise<void>((resolve, reject) => {
          const release = () => resolve()
          waiting.push(release)
          opts?.signal?.addEventListener(
            'abort',
            () => {
              const at = waiting.indexOf(release)
              if (at >= 0) waiting.splice(at, 1)
              reject(abortError())
            },
            { once: true },
          )
        })
        return validReply(requestedDimensions(user))
      } finally {
        inFlight--
      }
    },
  }
  return {
    llm,
    get inFlight() {
      return inFlight
    },
    get maxInFlight() {
      return maxInFlight
    },
    get total() {
      return total
    },
    get waiting() {
      return waiting.length
    },
    releaseAll() {
      for (const release of waiting.splice(0)) release()
    },
    async pump(done: () => boolean, timeoutMs = 3000) {
      const start = Date.now()
      while (!done()) {
        if (Date.now() - start > timeoutMs) throw new Error('timed out pumping the gated LLM')
        this.releaseAll()
        await new Promise((r) => setTimeout(r, 2))
      }
    },
  }
}

describe('createScoringQueue', () => {
  test('scores 5 candidates with at most 2 model calls in flight, and all end as done', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const cands = await seed(backend, 5)
    const queue = createScoringQueue(backend, { userId: 'alice', concurrency: 2, now: () => NOW, onUpdate: () => {} })
    queue.enqueue(cands.map((c) => c.id), job)
    const idle = queue.idle()
    await until(() => gate.waiting === 2) // both slots are in use before anything is released
    await gate.pump(() => gate.total >= 5 && gate.inFlight === 0)
    await idle
    expect(gate.maxInFlight).toBe(2)
    expect(gate.total).toBe(5)
    for (const c of cands) expect((await backend.storage.getCandidate(c.id))?.status).toBe('done')
    expect(queue.pending()).toBe(0)
  })

  test('the default concurrency is 2', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const cands = await seed(backend, 4)
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue(cands.map((c) => c.id), job)
    const idle = queue.idle()
    await until(() => gate.waiting === 2)
    await gate.pump(() => gate.total >= 4 && gate.inFlight === 0)
    await idle
    expect(gate.maxInFlight).toBe(2)
  })

  test('idle() resolves at once when nothing was enqueued', async () => {
    const queue = createScoringQueue(makeBackend(), { userId: 'alice', onUpdate: () => {} })
    await expect(queue.idle()).resolves.toBeUndefined()
    expect(queue.pending()).toBe(0)
  })

  test('onUpdate sees the candidate as scoring and then as done', async () => {
    const backend = makeBackend()
    const [c] = await seed(backend, 1)
    const seen: Array<[string, string]> = []
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: (u) => void seen.push([u.id, u.status]) })
    queue.enqueue([c.id], job)
    await queue.idle()
    expect(seen).toEqual([
      [c.id, 'scoring'],
      [c.id, 'done'],
    ])
  })

  test('the scoring update carries the lease that was just taken', async () => {
    const backend = makeBackend()
    const [c] = await seed(backend, 1)
    const updates: Candidate[] = []
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: (u) => void updates.push(u) })
    queue.enqueue([c.id], job)
    await queue.idle()
    expect(updates[0]).toMatchObject({ status: 'scoring', scoringBy: 'alice', scoringStartedAt: NOW })
    expect(updates[1].scoringBy).toBeUndefined()
  })

  test('two queues (two colleagues) on the same candidates score each one exactly once', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const cands = await seed(backend, 6)
    const ids = cands.map((c) => c.id)
    const alice = createScoringQueue(backend, { userId: 'alice', concurrency: 2, now: () => NOW, onUpdate: () => {} })
    const bob = createScoringQueue(backend, { userId: 'bob', concurrency: 2, now: () => NOW, onUpdate: () => {} })
    alice.enqueue(ids, job)
    bob.enqueue(ids, job)
    const both = Promise.all([alice.idle(), bob.idle()])
    await gate.pump(() => gate.total >= 6 && gate.inFlight === 0)
    await both
    expect(gate.total).toBe(6)
    for (const c of cands) expect((await backend.storage.getCandidate(c.id))?.status).toBe('done')
  })

  test('a candidate whose lease is 1 minute old and held by someone else is skipped', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1, { scoringBy: 'bob', scoringStartedAt: NOW - 60_000 })
    const queue = createScoringQueue(backend, { userId: 'alice', leaseMs: LEASE, now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], job)
    await queue.idle()
    expect(gate.total).toBe(0)
    expect(await backend.storage.getCandidate(c.id)).toMatchObject({ status: 'scoring', scoringBy: 'bob', scoringStartedAt: NOW - 60_000 })
  })

  test('a candidate whose lease is 6 minutes old is taken over and scored', async () => {
    const backend = makeBackend()
    const [c] = await seed(backend, 1, { scoringBy: 'bob', scoringStartedAt: NOW - 360_000 })
    const queue = createScoringQueue(backend, { userId: 'alice', leaseMs: LEASE, now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], job)
    await queue.idle()
    const saved = await backend.storage.getCandidate(c.id)
    expect(saved?.status).toBe('done')
    expect(saved?.scoringBy).toBeUndefined()
  })

  test('the lease time defaults to 300000 ms', async () => {
    const backend = makeBackend()
    const [fresh, expired] = [
      ...(await seed(backend, 1, { scoringBy: 'bob', scoringStartedAt: NOW - 299_000 })),
      ...(await seed(backend, 1, { scoringBy: 'bob', scoringStartedAt: NOW - 301_000 })),
    ]
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([fresh.id, expired.id], job)
    await queue.idle()
    expect((await backend.storage.getCandidate(fresh.id))?.status).toBe('scoring')
    expect((await backend.storage.getCandidate(expired.id))?.status).toBe('done')
  })

  test('a candidate that is already done and complete is left alone', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1, { status: 'done', scores: { education: okScore(7), skills: okScore(7) } })
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], job)
    await queue.idle()
    expect(gate.total).toBe(0)
  })

  test('a done candidate scored against an older JD is re-scored when enqueued', async () => {
    const backend = makeBackend()
    const newer = { ...job, jdVersion: 2 }
    const [c] = await seed(backend, 1, { status: 'done', scoredJdVersion: 1, scores: { education: okScore(1), skills: okScore(1) } })
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], newer)
    await queue.idle()
    const saved = await backend.storage.getCandidate(c.id)
    expect(saved).toMatchObject({ status: 'done', scoredJdVersion: 2 })
    expect(saved?.scores.education?.score).toBeGreaterThan(1) // the old score 1 was replaced
  })

  test('a candidate a colleague finishes between my read and my claim is not scored again', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const realClaim = backend.storage.claimCandidate.bind(backend.storage)
    backend.storage.claimCandidate = async (id, by, at, staleBefore) => {
      const current = (await backend.storage.getCandidate(id))!
      await backend.storage.saveCandidate({
        ...current,
        status: 'done',
        scores: { education: okScore(7), skills: okScore(7) },
        scoringBy: undefined,
        scoringStartedAt: undefined,
      })
      return realClaim(id, by, at, staleBefore)
    }
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], job)
    await queue.idle()
    expect(gate.total).toBe(0)
    const saved = await backend.storage.getCandidate(c.id)
    expect(saved?.status).toBe('done')
    expect(saved?.scoringBy).toBeUndefined()
    expect(saved?.scoringStartedAt).toBeUndefined()
  })

  test('ids that no longer exist are ignored', async () => {
    const backend = makeBackend()
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue(['ghost'], job)
    await expect(queue.idle()).resolves.toBeUndefined()
  })

  test('the same id enqueued twice is scored once', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id, c.id], job)
    queue.enqueue([c.id], job)
    const idle = queue.idle()
    await gate.pump(() => gate.total >= 1 && gate.inFlight === 0)
    await idle
    expect(gate.total).toBe(1)
  })

  test('pending() counts candidates that are queued or being scored', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const cands = await seed(backend, 3)
    const queue = createScoringQueue(backend, { userId: 'alice', concurrency: 1, now: () => NOW, onUpdate: () => {} })
    queue.enqueue(cands.map((c) => c.id), job)
    expect(queue.pending()).toBe(3)
    const idle = queue.idle()
    await gate.pump(() => gate.total >= 3 && gate.inFlight === 0)
    await idle
    expect(queue.pending()).toBe(0)
  })

  test('a failed candidate is reported through onUpdate as failed and does not stop the others', async () => {
    const calls: string[] = []
    const llm: LLMClient = {
      complete: async (_s, user) => {
        calls.push(user)
        return user.includes('坏简历') ? '不是 JSON' : validReply(requestedDimensions(user))
      },
    }
    const backend = makeBackend(llm)
    const bad = makeCandidate({ jobId: job.id, status: 'scoring', resumeText: '坏简历 林某' })
    const good = makeCandidate({ jobId: job.id, status: 'scoring', resumeText: '林晓雯 好简历' })
    await backend.storage.saveCandidate(bad)
    await backend.storage.saveCandidate(good)
    const last = new Map<string, string>()
    const queue = createScoringQueue(backend, { userId: 'alice', concurrency: 1, now: () => NOW, onUpdate: (u) => void last.set(u.id, u.status) })
    queue.enqueue([bad.id, good.id], job)
    await queue.idle()
    expect(last.get(bad.id)).toBe('failed')
    expect(last.get(good.id)).toBe('done')
    expect((await backend.storage.getCandidate(bad.id))?.status).toBe('failed')
  })

  test('a storage error does not wedge the queue: idle() still resolves and later work runs', async () => {
    const backend = makeBackend()
    const [first, second] = await seed(backend, 2)
    const real = backend.storage.getCandidate.bind(backend.storage)
    let failOnce = true
    backend.storage.getCandidate = async (id) => {
      if (id === first.id && failOnce) {
        failOnce = false
        throw new Error('storage unavailable')
      }
      return real(id)
    }
    const errors: Array<[unknown, string]> = []
    const queue = createScoringQueue(backend, {
      userId: 'alice',
      concurrency: 1,
      now: () => NOW,
      onUpdate: () => {},
      onError: (error, id) => void errors.push([error, id]),
    })
    queue.enqueue([first.id, second.id], job)
    await queue.idle()
    expect((await backend.storage.getCandidate(second.id))?.status).toBe('done')
    expect(errors).toHaveLength(1)
    expect(errors[0][1]).toBe(first.id)
    expect((errors[0][0] as Error).message).toBe('storage unavailable')
  })

  test('a model failure is reported through the candidate (failed), not through onError', async () => {
    const llm: LLMClient = { complete: async () => '不是 JSON' }
    const backend = makeBackend(llm)
    const [c] = await seed(backend, 1)
    const errors: unknown[] = []
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {}, onError: (e) => void errors.push(e) })
    queue.enqueue([c.id], job)
    await queue.idle()
    expect(errors).toEqual([])
    expect((await backend.storage.getCandidate(c.id))?.status).toBe('failed')
  })
})

describe('stop()', () => {
  test('after stop() no new model call is started, and idle() resolves', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const cands = await seed(backend, 4)
    const queue = createScoringQueue(backend, { userId: 'alice', concurrency: 1, now: () => NOW, onUpdate: () => {} })
    queue.enqueue(cands.map((c) => c.id), job)
    while (gate.total < 1) await new Promise((r) => setTimeout(r, 2))
    queue.stop()
    await queue.idle()
    gate.releaseAll()
    await new Promise((r) => setTimeout(r, 30))
    expect(gate.total).toBe(1)
    expect(queue.pending()).toBe(0)
  })

  test('the call in flight is aborted and its candidate goes back to how it was before the claim', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const updates: Candidate[] = []
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: (u) => void updates.push(u) })
    queue.enqueue([c.id], job)
    while (gate.total < 1) await new Promise((r) => setTimeout(r, 2))
    queue.stop()
    await queue.idle()
    const saved = await backend.storage.getCandidate(c.id)
    expect(saved).toEqual(c)
    expect(saved?.scoringBy).toBeUndefined()
    expect(saved?.scoringStartedAt).toBeUndefined()
    expect(updates.at(-1)).toEqual(c)
    expect(gate.waiting).toBe(0)
  })

  test('a candidate that was stopped can be claimed again by the next queue and finished', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const first = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    first.enqueue([c.id], job)
    while (gate.total < 1) await new Promise((r) => setTimeout(r, 2))
    first.stop()
    await first.idle()

    const second = createScoringQueue(backend, { userId: 'bob', now: () => NOW + 1000, onUpdate: () => {} })
    second.enqueue([c.id], job)
    const idle = second.idle()
    await gate.pump(() => gate.total >= 2 && gate.inFlight === 0)
    await idle
    expect((await backend.storage.getCandidate(c.id))?.status).toBe('done')
  })

  test('a candidate that was done before and re-scored then stopped keeps its old scores and status', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const newer = { ...job, jdVersion: 2 }
    const [c] = await seed(backend, 1, { status: 'done', scoredJdVersion: 1, scores: { education: okScore(5), skills: okScore(5) } })
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], newer)
    while (gate.total < 1) await new Promise((r) => setTimeout(r, 2))
    queue.stop()
    await queue.idle()
    expect(await backend.storage.getCandidate(c.id)).toEqual(c)
  })

  test('enqueue after stop() does nothing', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.stop()
    queue.enqueue([c.id], job)
    await queue.idle()
    expect(gate.total).toBe(0)
    expect(queue.pending()).toBe(0)
  })

  test('stop() on a queue that never ran, called twice, is harmless', async () => {
    const queue = createScoringQueue(makeBackend(), { userId: 'alice', onUpdate: () => {} })
    queue.stop()
    expect(() => queue.stop()).not.toThrow()
    await expect(queue.idle()).resolves.toBeUndefined()
  })
})

describe('cancel()', () => {
  test('a candidate still waiting is dropped without any model call; the others go on', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [first, second, third] = await seed(backend, 3)
    const queue = createScoringQueue(backend, { userId: 'alice', concurrency: 1, now: () => NOW, onUpdate: () => {} })
    queue.enqueue([first.id, second.id, third.id], job)
    await until(() => gate.waiting === 1)
    await queue.cancel(second.id)
    expect(queue.pending()).toBe(2)
    const idle = queue.idle()
    await gate.pump(() => gate.total >= 2 && gate.inFlight === 0)
    await idle
    expect(gate.total).toBe(2)
    expect((await backend.storage.getCandidate(second.id))).toEqual(second)
    expect((await backend.storage.getCandidate(third.id))?.status).toBe('done')
  })

  test('a candidate in flight is aborted and written back as it was before the promise resolves', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], job)
    await until(() => gate.waiting === 1)
    await queue.cancel(c.id)
    expect(await backend.storage.getCandidate(c.id)).toEqual(c)
    expect(gate.waiting).toBe(0)
    expect(queue.pending()).toBe(0)
    await queue.idle()
  })

  test('after cancel() deletes the record, nothing writes it back', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], job)
    await until(() => gate.waiting === 1)
    await queue.cancel(c.id)
    await backend.storage.deleteCandidate(c.id)
    gate.releaseAll()
    await new Promise((r) => setTimeout(r, 30))
    expect(await backend.storage.getCandidate(c.id)).toBeNull()
  })

  test('cancelling an id the queue does not know resolves at once', async () => {
    const queue = createScoringQueue(makeBackend(), { userId: 'alice', onUpdate: () => {} })
    await expect(queue.cancel('ghost')).resolves.toBeUndefined()
  })

  test('a cancelled candidate is not scored again because it was enqueued twice', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const queue = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    queue.enqueue([c.id], job)
    await until(() => gate.waiting === 1)
    queue.enqueue([c.id], job) // marks it to be looked at again after this run
    await queue.cancel(c.id)
    await queue.idle()
    expect(gate.total).toBe(1)
  })
})

describe('a lease that is no longer mine', () => {
  const later = NOW + LEASE + 60_000

  /** An LLM that answers after `release()`, and says how many calls it has received. */
  function heldLlm(score: number) {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const state = { calls: 0 }
    const llm: LLMClient = {
      complete: async (_s, user) => {
        state.calls++
        await held
        return validReply(requestedDimensions(user), { score })
      },
    }
    return { llm, state, release: () => release() }
  }

  test('a slow scorer whose lease was taken over cannot overwrite the new owner\'s result', async () => {
    const slow = heldLlm(3)
    const backend = makeBackend(slow.llm)
    const [c] = await seed(backend, 1)
    const aliceErrors: unknown[] = []
    const alice = createScoringQueue(backend, { userId: 'alice', leaseMs: LEASE, now: () => NOW, onUpdate: () => {}, onError: (e) => aliceErrors.push(e) })
    alice.enqueue([c.id], job)
    await until(() => slow.state.calls === 1)

    const bobBackend: Backend = { ...backend, llm: { complete: async (_s, user) => validReply(requestedDimensions(user), { score: 9 }) } }
    const bob = createScoringQueue(bobBackend, { userId: 'bob', leaseMs: LEASE, now: () => later, onUpdate: () => {} })
    bob.enqueue([c.id], job)
    await bob.idle()
    expect((await backend.storage.getCandidate(c.id))?.scores.education?.score).toBe(9)

    slow.release()
    await alice.idle()
    const saved = await backend.storage.getCandidate(c.id)
    expect(saved?.scores.education?.score).toBe(9)
    expect(saved?.status).toBe('done')
    expect(aliceErrors).toEqual([]) // losing the lease is not something to show the user
  })

  test('a candidate deleted from another window while being scored is not written back', async () => {
    const slow = heldLlm(5)
    const backend = makeBackend(slow.llm)
    const [c] = await seed(backend, 1, { resumeText: '含手机号 13800000000 的简历正文' })
    const alice = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    alice.enqueue([c.id], job)
    await until(() => slow.state.calls === 1)
    await backend.storage.deleteCandidate(c.id) // the colleague's window, which this queue knows nothing about
    slow.release()
    await alice.idle()
    expect(await backend.storage.getCandidate(c.id)).toBeNull()
  })

  test('a candidate deleted between the claim and the first write is not brought back, and no model call is made', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1, { resumeText: '含手机号 13800000000 的简历正文' })
    // The colleague's delete lands right after my claim, while I re-read the candidate.
    const realGet = backend.storage.getCandidate.bind(backend.storage)
    let reads = 0
    backend.storage.getCandidate = async (id) => {
      const found = await realGet(id)
      if (++reads === 2) await backend.storage.deleteCandidate(id) // the re-read after the claim
      return found
    }
    const alice = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    alice.enqueue([c.id], job)
    await alice.idle()
    expect(gate.total).toBe(0)
    expect(await realGet(c.id)).toBeNull()
  })

  test('a lease taken over between the claim and the first write leaves the new owner\'s record alone', async () => {
    const gate = gatedLlm()
    const backend = makeBackend(gate.llm)
    const [c] = await seed(backend, 1)
    const realGet = backend.storage.getCandidate.bind(backend.storage)
    let reads = 0
    backend.storage.getCandidate = async (id) => {
      const found = await realGet(id)
      if (++reads === 2) await backend.storage.saveCandidate({ ...found!, scoringBy: 'bob', scoringStartedAt: NOW + 1, summary: 'bob 在写' })
      return found
    }
    const alice = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {} })
    alice.enqueue([c.id], job)
    await alice.idle()
    expect(gate.total).toBe(0)
    expect(await realGet(c.id)).toMatchObject({ scoringBy: 'bob', summary: 'bob 在写' })
  })

  test('stopping after the lease was taken over does not put the old state back', async () => {
    const slow = heldLlm(5)
    const backend = makeBackend(slow.llm)
    const [c] = await seed(backend, 1)
    const alice = createScoringQueue(backend, { userId: 'alice', leaseMs: LEASE, now: () => NOW, onUpdate: () => {} })
    alice.enqueue([c.id], job)
    await until(() => slow.state.calls === 1)
    await backend.storage.claimCandidate(c.id, 'bob', later, later - LEASE) // bob takes it over
    alice.stop()
    slow.release() // the model call ends; the stopped queue must not write anything for it
    await new Promise((r) => setTimeout(r, 30))
    expect(await backend.storage.getCandidate(c.id)).toMatchObject({ scoringBy: 'bob', scoringStartedAt: later, status: 'scoring' })
  })

  test('when saving the new scores fails the candidate is put back as it was and the error is reported, not marked failed', async () => {
    const backend = makeBackend()
    const [c] = await seed(backend, 1)
    const realSave = backend.storage.saveIfLeased.bind(backend.storage)
    backend.storage.saveIfLeased = async (next, by, at) => {
      if (next.status === 'done') throw new Error('disk full')
      return realSave(next, by, at)
    }
    const errors: string[] = []
    const alice = createScoringQueue(backend, { userId: 'alice', now: () => NOW, onUpdate: () => {}, onError: (e) => errors.push((e as Error).message) })
    alice.enqueue([c.id], job)
    await alice.idle()
    expect(errors).toEqual(['disk full'])
    const saved = await backend.storage.getCandidate(c.id)
    expect(saved?.status).toBe('scoring')
    expect(saved?.scoringBy).toBeUndefined()
  })
})
