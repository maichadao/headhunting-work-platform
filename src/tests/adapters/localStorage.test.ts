import 'fake-indexeddb/auto'
import { createLocalStorage } from '../../adapters/local/storage'
import { makeCandidate, makeJob } from '../helpers/factories'

let n = 0
const freshName = () => `test-db-${++n}-${Math.random().toString(36).slice(2)}`
const fresh = () => createLocalStorage(freshName())
const blob = (text = 'pdf bytes') => new Blob([text], { type: 'application/pdf' })

describe('jobs', () => {
  test('saveJob then listJobs and getJob return every field', async () => {
    const storage = fresh()
    const job = makeJob({ title: '高级财务分析师', jd: '要求：精通 Excel' })
    await storage.saveJob(job)
    expect(await storage.listJobs()).toEqual([job])
    expect(await storage.getJob(job.id)).toEqual(job)
  })

  test('listJobs sorts by updatedAt descending', async () => {
    const storage = fresh()
    const old = makeJob({ updatedAt: 100 })
    const newest = makeJob({ updatedAt: 300 })
    const middle = makeJob({ updatedAt: 200 })
    for (const job of [old, newest, middle]) await storage.saveJob(job)
    expect((await storage.listJobs()).map((j) => j.id)).toEqual([newest.id, middle.id, old.id])
  })

  test('saving a job with an existing id replaces it', async () => {
    const storage = fresh()
    const job = makeJob({ jdVersion: 1 })
    await storage.saveJob(job)
    await storage.saveJob({ ...job, jdVersion: 2 })
    const all = await storage.listJobs()
    expect(all).toHaveLength(1)
    expect(all[0].jdVersion).toBe(2)
  })

  test('getJob returns null for an unknown id', async () => {
    expect(await fresh().getJob('nope')).toBeNull()
  })

  test('data survives opening the same database again (page reload)', async () => {
    const name = freshName()
    const job = makeJob()
    await createLocalStorage(name).saveJob(job)
    expect(await createLocalStorage(name).getJob(job.id)).toEqual(job)
  })
})

describe('candidates', () => {
  test('listCandidates returns only the candidates of that job', async () => {
    const storage = fresh()
    const a1 = makeCandidate({ jobId: 'a' })
    const a2 = makeCandidate({ jobId: 'a' })
    const b1 = makeCandidate({ jobId: 'b' })
    for (const c of [a1, a2, b1]) await storage.saveCandidate(c)
    expect((await storage.listCandidates('a')).map((c) => c.id).sort()).toEqual([a1.id, a2.id].sort())
    expect((await storage.listCandidates('b')).map((c) => c.id)).toEqual([b1.id])
    expect(await storage.listCandidates('none')).toEqual([])
  })

  test('getCandidate returns the saved candidate with its scores, or null', async () => {
    const storage = fresh()
    const c = makeCandidate({
      status: 'done',
      scores: { skills: { score: 8, status: 'ok', reason: '熟练', evidence: [{ quote: 'SQL', verified: true }] } },
    })
    await storage.saveCandidate(c)
    expect(await storage.getCandidate(c.id)).toEqual(c)
    expect(await storage.getCandidate('nope')).toBeNull()
  })

  test('deleteCandidate removes the record and its resume file', async () => {
    const storage = fresh()
    const c = makeCandidate()
    await storage.saveCandidate(c)
    await storage.uploadResume(c.resumePath, blob())
    await storage.deleteCandidate(c.id)
    expect(await storage.getCandidate(c.id)).toBeNull()
    await expect(storage.resumeUrl(c.resumePath)).rejects.toThrow()
  })

  test('deleteJob removes its scoring rows but keeps the library files, and leaves other jobs alone', async () => {
    const storage = fresh()
    const doomed = makeJob()
    const kept = makeJob()
    await storage.saveJob(doomed)
    await storage.saveJob(kept)
    const gone1 = makeCandidate({ jobId: doomed.id })
    const gone2 = makeCandidate({ jobId: doomed.id })
    const stays = makeCandidate({ jobId: kept.id })
    for (const c of [gone1, gone2, stays]) {
      await storage.saveCandidate(c)
      await storage.uploadResume(c.resumePath, blob())
    }
    await storage.deleteJob(doomed.id)
    expect(await storage.getJob(doomed.id)).toBeNull()
    expect(await storage.listCandidates(doomed.id)).toEqual([])
    // The resumes belong to the library now, so the files outlive the job that first scored them.
    expect(await storage.resumeUrl(gone1.resumePath)).toMatch(/^blob:/)
    expect(await storage.resumeUrl(gone2.resumePath)).toMatch(/^blob:/)
    expect(await storage.getJob(kept.id)).not.toBeNull()
    expect(await storage.listCandidates(kept.id)).toHaveLength(1)
    expect(await storage.resumeUrl(stays.resumePath)).toMatch(/^blob:/)
  })

  test('deleting an unknown job or candidate does not throw', async () => {
    const storage = fresh()
    await expect(storage.deleteJob('nope')).resolves.toBeUndefined()
    await expect(storage.deleteCandidate('nope')).resolves.toBeUndefined()
  })
})

describe('claimCandidate', () => {
  const NOW = 1_000_000
  const STALE_BEFORE = NOW - 300_000

  test('succeeds when there is no lease and writes who and when', async () => {
    const storage = fresh()
    const c = makeCandidate()
    await storage.saveCandidate(c)
    expect(await storage.claimCandidate(c.id, 'alice', NOW, STALE_BEFORE)).toBe(true)
    const saved = await storage.getCandidate(c.id)
    expect(saved).toMatchObject({ scoringBy: 'alice', scoringStartedAt: NOW })
  })

  test('fails when another lease is newer than staleBefore, and leaves it untouched', async () => {
    const storage = fresh()
    const c = makeCandidate({ scoringBy: 'bob', scoringStartedAt: NOW - 60_000 })
    await storage.saveCandidate(c)
    expect(await storage.claimCandidate(c.id, 'alice', NOW, STALE_BEFORE)).toBe(false)
    expect(await storage.getCandidate(c.id)).toMatchObject({ scoringBy: 'bob', scoringStartedAt: NOW - 60_000 })
  })

  test('succeeds when the existing lease is older than staleBefore and takes it over', async () => {
    const storage = fresh()
    const c = makeCandidate({ scoringBy: 'bob', scoringStartedAt: NOW - 360_000 })
    await storage.saveCandidate(c)
    expect(await storage.claimCandidate(c.id, 'alice', NOW, STALE_BEFORE)).toBe(true)
    expect(await storage.getCandidate(c.id)).toMatchObject({ scoringBy: 'alice', scoringStartedAt: NOW })
  })

  test('a lease exactly at staleBefore is still valid', async () => {
    const storage = fresh()
    const c = makeCandidate({ scoringBy: 'bob', scoringStartedAt: STALE_BEFORE })
    await storage.saveCandidate(c)
    expect(await storage.claimCandidate(c.id, 'alice', NOW, STALE_BEFORE)).toBe(false)
  })

  test('returns false for a candidate that does not exist', async () => {
    expect(await fresh().claimCandidate('nope', 'alice', NOW, STALE_BEFORE)).toBe(false)
  })

  test('of two simultaneous claims exactly one wins', async () => {
    const storage = fresh()
    const c = makeCandidate()
    await storage.saveCandidate(c)
    const results = await Promise.all([
      storage.claimCandidate(c.id, 'alice', NOW, STALE_BEFORE),
      storage.claimCandidate(c.id, 'bob', NOW, STALE_BEFORE),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    const saved = await storage.getCandidate(c.id)
    expect(saved?.scoringBy).toBe(results[0] ? 'alice' : 'bob')
  })

  test('claiming does not change any other field of the candidate', async () => {
    const storage = fresh()
    const c = makeCandidate({ name: '林晓雯', summary: 's', status: 'scoring' })
    await storage.saveCandidate(c)
    await storage.claimCandidate(c.id, 'alice', NOW, STALE_BEFORE)
    expect(await storage.getCandidate(c.id)).toEqual({ ...c, scoringBy: 'alice', scoringStartedAt: NOW })
  })
})

describe('resume files', () => {
  test('after uploadResume, resumeUrl returns a blob: url', async () => {
    const storage = fresh()
    await storage.uploadResume('u/resumes/j/c-a.pdf', blob())
    expect(await storage.resumeUrl('u/resumes/j/c-a.pdf')).toMatch(/^blob:/)
  })

  test('resumeUrl rejects for a path that was never uploaded', async () => {
    await expect(fresh().resumeUrl('u/resumes/j/missing.pdf')).rejects.toThrow()
  })

  test('resumePath carries the user and the library resume, and replaces unsafe characters in the file name', () => {
    const path = fresh().resumePath('u1', 'r1', '林 晓雯/简历 (终版).pdf')
    expect(path.startsWith('u1/resumes/r1-')).toBe(true)
    expect(path).toBe('u1/resumes/r1-林_晓雯_简历__终版_.pdf')
    expect(path.slice('u1/resumes/'.length)).not.toContain('/')
  })
})

describe('saveIfLeased', () => {
  const NOW = 1_000_000

  test('writes the candidate while the stored lease is still the caller\'s, and returns true', async () => {
    const storage = fresh()
    const c = makeCandidate({ scoringBy: 'alice', scoringStartedAt: NOW })
    await storage.saveCandidate(c)
    const done = { ...c, status: 'done' as const, scoringBy: undefined, scoringStartedAt: undefined, summary: '新结果' }
    expect(await storage.saveIfLeased(done, 'alice', NOW)).toBe(true)
    expect(await storage.getCandidate(c.id)).toMatchObject({ status: 'done', summary: '新结果' })
  })

  test('refuses when another member took the lease over, and leaves the stored candidate as it is', async () => {
    const storage = fresh()
    const c = makeCandidate({ scoringBy: 'bob', scoringStartedAt: NOW + 400_000, summary: 'bob 的结果' })
    await storage.saveCandidate(c)
    expect(await storage.saveIfLeased({ ...c, summary: 'alice 迟到的结果' }, 'alice', NOW)).toBe(false)
    expect((await storage.getCandidate(c.id))?.summary).toBe('bob 的结果')
  })

  test('refuses when the lease time differs, even for the same member', async () => {
    const storage = fresh()
    const c = makeCandidate({ scoringBy: 'alice', scoringStartedAt: NOW + 1 })
    await storage.saveCandidate(c)
    expect(await storage.saveIfLeased({ ...c, summary: 'x' }, 'alice', NOW)).toBe(false)
  })

  test('never re-creates a candidate that was deleted meanwhile', async () => {
    const storage = fresh()
    const c = makeCandidate({ scoringBy: 'alice', scoringStartedAt: NOW })
    await storage.saveCandidate(c)
    await storage.deleteCandidate(c.id)
    expect(await storage.saveIfLeased(c, 'alice', NOW)).toBe(false)
    expect(await storage.getCandidate(c.id)).toBeNull()
  })
})
