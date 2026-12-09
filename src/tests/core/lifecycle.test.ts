import 'fake-indexeddb/auto'
import { hasScoringWork, needsScoring, reopenFailed, updateDimensions, updateJd } from '../../core/lifecycle'
import type { Candidate } from '../../core/types'
import { dimsEnabled, makeCandidate, makeJob, okScore } from '../helpers/factories'
import { makeBackend } from '../helpers/backend'

const LEASE = 300_000
const NOW = 10_000_000

const fullScores = () => ({
  education: okScore(7),
  domain_fit: okScore(7),
  experience: okScore(7),
  skills: okScore(7),
  achievements: okScore(7),
})

describe('updateJd', () => {
  test('a change of wording bumps jdVersion by one and stamps updatedAt', () => {
    const job = makeJob({ jd: '要求：精通 Excel', jdVersion: 3, updatedAt: 10 })
    const next = updateJd(job, '要求：精通 Excel 和 SQL', 5000)
    expect(next).toMatchObject({ jd: '要求：精通 Excel 和 SQL', jdVersion: 4, updatedAt: 5000 })
  })

  test('does not modify the job it was given', () => {
    const job = makeJob({ jd: 'a', jdVersion: 1 })
    updateJd(job, 'b', 99)
    expect(job).toMatchObject({ jd: 'a', jdVersion: 1 })
  })

  test('the exact same text returns the same job object', () => {
    const job = makeJob({ jd: '要求：精通 Excel' })
    expect(updateJd(job, '要求：精通 Excel')).toBe(job)
  })

  test.each([
    ['trailing spaces on a line', '要求：精通 Excel   \n五年经验'],
    ['leading and trailing blank lines', '\n\n要求：精通 Excel\n五年经验\n\n'],
    ['runs of blank lines', '要求：精通 Excel\n\n\n\n五年经验'],
    ['Windows line endings', '要求：精通 Excel\r\n五年经验'],
    ['surrounding spaces', '   要求：精通 Excel\n五年经验   '],
  ])('whitespace-only change (%s) keeps jdVersion', (_label, edited) => {
    const job = makeJob({ jd: '要求：精通 Excel\n五年经验', jdVersion: 2 })
    const next = updateJd(job, edited, 777)
    expect(next.jdVersion).toBe(2)
    expect(next.jd).toBe(edited)
    expect(next.updatedAt).toBe(777)
  })

  test('a change inside a line is not whitespace-only', () => {
    const job = makeJob({ jd: '五年经验', jdVersion: 1 })
    expect(updateJd(job, '五 年 经验').jdVersion).toBe(2)
  })

  test('emptying the JD counts as a change', () => {
    expect(updateJd(makeJob({ jd: '要求', jdVersion: 1 }), '').jdVersion).toBe(2)
  })

  test('a JD that is only whitespace equals an empty one', () => {
    expect(updateJd(makeJob({ jd: '', jdVersion: 1 }), '  \n ').jdVersion).toBe(1)
  })
})

describe('updateDimensions', () => {
  test('replaces the dimensions, stamps updatedAt and never touches jdVersion', () => {
    const job = makeJob({ jdVersion: 4, updatedAt: 1 })
    const dims = dimsEnabled(['skills'], 5)
    const next = updateDimensions(job, dims, 9000)
    expect(next.dimensions).toEqual(dims)
    expect(next).toMatchObject({ jdVersion: 4, updatedAt: 9000, jd: job.jd, id: job.id })
    expect(job.dimensions).not.toEqual(dims)
  })
})

describe('needsScoring', () => {
  const job = makeJob({ jdVersion: 2 })

  test('parsing → false', () => {
    expect(needsScoring(makeCandidate({ status: 'parsing' }), job, NOW, LEASE)).toBe(false)
  })

  test('failed → false (a failure waits for a manual retry)', () => {
    expect(needsScoring(makeCandidate({ status: 'failed', scoredJdVersion: 1 }), job, NOW, LEASE)).toBe(false)
  })

  test('done, same jdVersion, every enabled dimension scored → false', () => {
    const c = makeCandidate({ status: 'done', scoredJdVersion: 2, scores: fullScores() })
    expect(needsScoring(c, job, NOW, LEASE)).toBe(false)
  })

  test('done but scored against an older jdVersion → true', () => {
    const c = makeCandidate({ status: 'done', scoredJdVersion: 1, scores: fullScores() })
    expect(needsScoring(c, job, NOW, LEASE)).toBe(true)
  })

  test('done but an enabled dimension has no score → true', () => {
    const scores = fullScores()
    delete (scores as Partial<typeof scores>).skills
    expect(needsScoring(makeCandidate({ status: 'done', scoredJdVersion: 2, scores }), job, NOW, LEASE)).toBe(true)
  })

  test('done with a not_mentioned score is complete → false', () => {
    const scores = { ...fullScores(), skills: { score: null, status: 'not_mentioned' as const, reason: '', evidence: [] } }
    expect(needsScoring(makeCandidate({ status: 'done', scoredJdVersion: 2, scores }), job, NOW, LEASE)).toBe(false)
  })

  test('a score for a disabled dimension does not matter', () => {
    const c = makeCandidate({ status: 'done', scoredJdVersion: 2, scores: { ...fullScores(), growth: okScore(5) } })
    expect(needsScoring(c, job, NOW, LEASE)).toBe(false)
  })

  test('scoring with no lease at all (just uploaded) → true', () => {
    expect(needsScoring(makeCandidate({ status: 'scoring' }), job, NOW, LEASE)).toBe(true)
  })

  test('scoring with a lease older than the lease time → true', () => {
    const c = makeCandidate({ status: 'scoring', scoringBy: 'bob', scoringStartedAt: NOW - LEASE - 1 })
    expect(needsScoring(c, job, NOW, LEASE)).toBe(true)
  })

  test('scoring with a fresh lease → false', () => {
    const c = makeCandidate({ status: 'scoring', scoringBy: 'bob', scoringStartedAt: NOW - 60_000 })
    expect(needsScoring(c, job, NOW, LEASE)).toBe(false)
  })

  test('a lease exactly one lease-time old still counts as held, like claimCandidate', () => {
    const c = makeCandidate({ status: 'scoring', scoringBy: 'bob', scoringStartedAt: NOW - LEASE })
    expect(needsScoring(c, job, NOW, LEASE)).toBe(false)
  })
})

describe('hasScoringWork', () => {
  const job = makeJob({ jdVersion: 2 })

  test('scoring is work whoever holds the lease', () => {
    expect(hasScoringWork(makeCandidate({ status: 'scoring', scoringBy: 'me', scoringStartedAt: NOW }), job)).toBe(true)
  })

  test('done and complete is no work; done and incomplete or stale is work', () => {
    const scores = fullScores()
    expect(hasScoringWork(makeCandidate({ status: 'done', scoredJdVersion: 2, scores }), job)).toBe(false)
    expect(hasScoringWork(makeCandidate({ status: 'done', scoredJdVersion: 2, scores: {} }), job)).toBe(true)
    expect(hasScoringWork(makeCandidate({ status: 'done', scoredJdVersion: 1, scores }), job)).toBe(true)
  })

  test('parsing and failed are never work for the queue', () => {
    expect(hasScoringWork(makeCandidate({ status: 'parsing' }), job)).toBe(false)
    expect(hasScoringWork(makeCandidate({ status: 'failed' }), job)).toBe(false)
  })
})

describe('reopenFailed', () => {
  const NOW = 90_000_000
  const LEASE = 300_000

  async function setupFailed(over: Partial<Candidate> = {}) {
    const backend = makeBackend()
    const c = makeCandidate({ status: 'failed', error: '评分失败：x', ...over })
    await backend.storage.saveCandidate(c)
    return { storage: backend.storage, c }
  }

  test('a failed candidate becomes scoring with no lease left, ready for the queue', async () => {
    const { storage, c } = await setupFailed()
    const r = await reopenFailed(storage, c.id, 'alice', LEASE, () => NOW)
    expect(r.kind).toBe('queued')
    const stored = await storage.getCandidate(c.id)
    expect(stored).toMatchObject({ status: 'scoring' })
    expect(stored?.scoringBy).toBeUndefined()
    expect(stored?.scoringStartedAt).toBeUndefined()
  })

  test('a candidate a colleague has finished meanwhile is left as it is, and handed back', async () => {
    const { storage, c } = await setupFailed()
    await storage.saveCandidate({ ...c, status: 'done', summary: '同事的结果', error: undefined })
    const r = await reopenFailed(storage, c.id, 'alice', LEASE, () => NOW)
    expect(r).toMatchObject({ kind: 'unchanged', candidate: { status: 'done', summary: '同事的结果' } })
    const stored = await storage.getCandidate(c.id)
    expect(stored).toMatchObject({ status: 'done', summary: '同事的结果' })
    expect(stored?.scoringBy).toBeUndefined() // the lease taken for the check is given back
  })

  test('a candidate deleted meanwhile is not brought back', async () => {
    const { storage, c } = await setupFailed()
    await storage.deleteCandidate(c.id)
    const r = await reopenFailed(storage, c.id, 'alice', LEASE, () => NOW)
    expect(r).toEqual({ kind: 'unchanged', candidate: null })
    expect(await storage.getCandidate(c.id)).toBeNull()
  })

  test('a candidate a colleague is scoring right now (live lease) is not touched', async () => {
    const { storage, c } = await setupFailed()
    await storage.saveCandidate({ ...c, status: 'scoring', scoringBy: 'bob', scoringStartedAt: NOW - 1000 })
    const r = await reopenFailed(storage, c.id, 'alice', LEASE, () => NOW)
    expect(r).toMatchObject({ kind: 'unchanged', candidate: { status: 'scoring', scoringBy: 'bob' } })
    expect(await storage.getCandidate(c.id)).toMatchObject({ status: 'scoring', scoringBy: 'bob', scoringStartedAt: NOW - 1000 })
  })

  test('a candidate deleted between the claim and the write is not brought back', async () => {
    const { storage, c } = await setupFailed({ resumeText: '含手机号 13800000000' })
    const realGet = storage.getCandidate.bind(storage)
    storage.getCandidate = async (id) => {
      const found = await realGet(id)
      await storage.deleteCandidate(id) // the colleague's delete lands right after I read it
      return found
    }
    const r = await reopenFailed(storage, c.id, 'alice', LEASE, () => NOW)
    expect(r.kind).toBe('unchanged')
    expect(await realGet(c.id)).toBeNull()
  })

  test('a storage error is thrown to the caller', async () => {
    const { storage, c } = await setupFailed()
    storage.claimCandidate = async () => {
      throw new Error('db down')
    }
    await expect(reopenFailed(storage, c.id, 'alice', LEASE, () => NOW)).rejects.toThrow('db down')
  })
})
