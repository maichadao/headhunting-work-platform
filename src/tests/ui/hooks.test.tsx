// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { BackendProvider } from '../../hooks/useBackend'
import { useCandidates } from '../../hooks/useCandidates'
import { useJobs } from '../../hooks/useJobs'
import { abortError } from '../../core/abort'
import type { AppUser, Backend, LLMClient } from '../../adapters/types'
import type { Candidate, DimensionKey, Job } from '../../core/types'
import { makeCandidate, makeJob, okScore } from '../helpers/factories'
import { fixtureFile, makeBackend, recordingLlm, requestedDimensions, scripted, validReply } from '../helpers/backend'

const USER: AppUser = { id: 'alice', email: 'a@x', name: 'Alice' }
const JD = '岗位：财务分析师。要求：精通 Excel，负责财务分析与预算编制。'
const WAIT = { timeout: 4000 }

function setup(backend: Backend) {
  const wrapper = ({ children }: { children: ReactNode }) => <BackendProvider backend={backend}>{children}</BackendProvider>
  return renderHook(
    ({ jobId, user }: { jobId: string | null; user?: AppUser }) => {
      const jobsApi = useJobs()
      const job = jobsApi.jobs.find((j) => j.id === jobId) ?? null
      return { jobsApi, job, cands: useCandidates(job, user ?? USER) }
    },
    { wrapper, initialProps: { jobId: null as string | null } },
  )
}

type Harness = ReturnType<typeof setup>

async function openNewJob(h: Harness, title = '测试岗位'): Promise<Job> {
  let job!: Job
  await act(async () => {
    job = await h.result.current.jobsApi.createJob(title)
  })
  await act(async () => {
    job = await h.result.current.jobsApi.saveJd(job, JD)
  })
  h.rerender({ jobId: job.id })
  await waitFor(() => expect(h.result.current.cands.loading).toBe(false), WAIT)
  return job
}

const statuses = (h: Harness) => h.result.current.cands.ranked.map((r) => r.status)
const allIn = (h: Harness, status: string, count: number) => () => {
  expect(statuses(h)).toHaveLength(count)
  expect(statuses(h).every((s) => s === status)).toBe(true)
}

async function upload(h: Harness, files: File[]) {
  let out!: { skipped: string[] }
  await act(async () => {
    out = await h.result.current.cands.upload(files)
  })
  return out
}

const twoFiles = () => [fixtureFile('sample.pdf'), fixtureFile('sample.docx')]

describe('useJobs', () => {
  test('createJob adds the job with the 5 default dimensions and jdVersion 1', async () => {
    const h = setup(makeBackend())
    await waitFor(() => expect(h.result.current.jobsApi.loading).toBe(false), WAIT)
    let job!: Job
    await act(async () => {
      job = await h.result.current.jobsApi.createJob('  财务分析师  ')
    })
    expect(h.result.current.jobsApi.jobs.map((j) => j.id)).toEqual([job.id])
    expect(job.title).toBe('财务分析师')
    expect(job.jdVersion).toBe(1)
    expect(job.dimensions.filter((d) => d.enabled)).toHaveLength(5)
  })

  test('a blank title becomes 未命名岗位', async () => {
    const h = setup(makeBackend())
    let job!: Job
    await act(async () => {
      job = await h.result.current.jobsApi.createJob('   ')
    })
    expect(job.title).toBe('未命名岗位')
  })

  test('new jobs are listed first, and survive a reload from storage', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    await act(async () => {
      await h.result.current.jobsApi.createJob('第一个')
    })
    await act(async () => {
      await h.result.current.jobsApi.createJob('第二个')
    })
    expect(h.result.current.jobsApi.jobs.map((j) => j.title)).toEqual(['第二个', '第一个'])
    const again = setup(backend)
    await waitFor(() => expect(again.result.current.jobsApi.jobs).toHaveLength(2), WAIT)
  })

  test('saveJd with new wording bumps jdVersion; a whitespace-only edit does not', async () => {
    const h = setup(makeBackend())
    let job!: Job
    await act(async () => {
      job = await h.result.current.jobsApi.createJob('岗位')
      job = await h.result.current.jobsApi.saveJd(job, '要求 Excel')
    })
    expect(job.jdVersion).toBe(2)
    await act(async () => {
      job = await h.result.current.jobsApi.saveJd(job, '要求 Excel  \n')
    })
    expect(job.jdVersion).toBe(2)
    expect(h.result.current.jobsApi.jobs[0].jd).toBe('要求 Excel  \n')
  })

  test('two edits made without waiting for each other both end up saved', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    let job!: Job
    await act(async () => {
      job = await h.result.current.jobsApi.createJob('岗位')
    })
    const dims = job.dimensions.map((d) => (d.key === 'skills' ? { ...d, level: 5 as const } : d))
    await act(async () => {
      await Promise.all([h.result.current.jobsApi.saveJd(job, '新的 JD'), h.result.current.jobsApi.saveDimensions(job, dims)])
    })
    const saved = (await backend.storage.getJob(job.id))!
    expect(saved.jd).toBe('新的 JD')
    expect(saved.jdVersion).toBe(2)
    expect(saved.dimensions.find((d) => d.key === 'skills')?.level).toBe(5)
  })

  test('a failed save rejects, and the list goes back to what storage holds', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    let job!: Job
    await act(async () => {
      job = await h.result.current.jobsApi.createJob('岗位')
    })
    const realSave = backend.storage.saveJob.bind(backend.storage)
    backend.storage.saveJob = async () => {
      throw new Error('disk full')
    }
    await act(async () => {
      await expect(h.result.current.jobsApi.saveJd(job, '不会保存')).rejects.toThrow('disk full')
    })
    backend.storage.saveJob = realSave
    expect(h.result.current.jobsApi.jobs[0].jd).toBe('')
    // A later edit still works: the failed one did not wedge the write chain.
    await act(async () => {
      await h.result.current.jobsApi.saveJd(job, '能保存')
    })
    expect((await backend.storage.getJob(job.id))?.jd).toBe('能保存')
  })

  test('editing a job that no longer exists rejects', async () => {
    const h = setup(makeBackend())
    await waitFor(() => expect(h.result.current.jobsApi.loading).toBe(false), WAIT)
    await act(async () => {
      await expect(h.result.current.jobsApi.saveJd(makeJob(), 'x')).rejects.toThrow('岗位不存在')
    })
  })

  test('removeJob removes it from the list and from storage, with its candidates', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    let job!: Job
    await act(async () => {
      job = await h.result.current.jobsApi.createJob('岗位')
    })
    await backend.storage.saveCandidate(makeCandidate({ jobId: job.id, status: 'failed' }))
    await act(async () => {
      await h.result.current.jobsApi.removeJob(job.id)
    })
    expect(h.result.current.jobsApi.jobs).toEqual([])
    expect(await backend.storage.getJob(job.id)).toBeNull()
    expect(await backend.storage.listCandidates(job.id)).toEqual([])
  })

  test('a storage error while loading is reported, not thrown', async () => {
    const backend = makeBackend()
    backend.storage.listJobs = async () => {
      throw new Error('db blocked')
    }
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.error).toBe('db blocked'), WAIT)
    expect(h.result.current.jobsApi.loading).toBe(false)
  })
})

describe('useCandidates: scoring and ranking', () => {
  test('two uploaded resumes are scored, ranked, and progress returns to zero', async () => {
    const h = setup(makeBackend())
    await openNewJob(h)
    const { skipped } = await upload(h, twoFiles())
    expect(skipped).toEqual([])
    await waitFor(allIn(h, 'done', 2), WAIT)
    await waitFor(() => expect(h.result.current.cands.progress).toEqual({ done: 0, total: 0 }), WAIT)
    const ranks = h.result.current.cands.ranked.map((r) => r.rank)
    expect(ranks).toEqual([1, 2])
    const totals = h.result.current.cands.ranked.map((r) => r.total)
    expect(totals[0]).toBeGreaterThanOrEqual(totals[1])
  })

  test('progress counts the batch while it runs: 0/2, then 1/2, then back to 0/0', async () => {
    let release: () => void = () => {}
    const open = new Promise<void>((resolve) => (release = resolve))
    const gated: LLMClient = {
      complete: async (_s, user) => {
        await open
        return validReply(requestedDimensions(user))
      },
    }
    const h = setup(makeBackend(gated))
    await openNewJob(h)
    await upload(h, twoFiles())
    await waitFor(() => expect(h.result.current.cands.progress).toEqual({ done: 0, total: 2 }), WAIT)
    release()
    await waitFor(allIn(h, 'done', 2), WAIT)
    await waitFor(() => expect(h.result.current.cands.progress).toEqual({ done: 0, total: 0 }), WAIT)
  })

  test('when saving the second file of an upload fails, the first one is shown and scored, and the error names what is left', async () => {
    const backend = makeBackend()
    const real = backend.storage.saveCandidate.bind(backend.storage)
    let uploadSaves = 0
    const h = setup(backend)
    await openNewJob(h)
    backend.storage.saveCandidate = async (c) => {
      if (c.status === 'scoring' && c.scoringBy === undefined && ++uploadSaves === 2) throw new Error('db down')
      return real(c)
    }
    let message = ''
    await act(async () => {
      await h.result.current.cands.upload([fixtureFile('sample.pdf', 'a.pdf'), fixtureFile('sample.docx', 'b.docx')]).catch((e: Error) => (message = e.message))
    })
    expect(message).toContain('db down')
    expect(message).toContain('未处理 1 份')
    expect(message).toContain('b.docx')
    await waitFor(allIn(h, 'done', 1), WAIT) // a.pdf is listed and gets scored
    expect(h.result.current.cands.ranked[0].candidate.fileName).toBe('a.pdf')
  })

  test('changing weights re-ranks without a single new model call', async () => {
    const { llm, calls } = recordingLlm()
    const h = setup(makeBackend(llm))
    const job = await openNewJob(h)
    await upload(h, twoFiles())
    await waitFor(allIn(h, 'done', 2), WAIT)
    const callsBefore = calls.length
    const before = h.result.current.cands.ranked.map((r) => r.total)

    const dims = job.dimensions.map((d) => (d.key === 'skills' ? { ...d, level: 5 as const } : d))
    await act(async () => {
      await h.result.current.jobsApi.saveDimensions(h.result.current.job!, dims)
    })
    await waitFor(() => expect(h.result.current.cands.ranked.map((r) => r.total)).not.toEqual(before), WAIT)
    await new Promise((r) => setTimeout(r, 50))
    expect(calls.length).toBe(callsBefore)
    expect(statuses(h)).toEqual(['done', 'done'])
  })

  test('ticking a new dimension scores only that dimension, once per candidate', async () => {
    const { llm, calls } = recordingLlm()
    const h = setup(makeBackend(llm))
    await openNewJob(h)
    await upload(h, twoFiles())
    await waitFor(allIn(h, 'done', 2), WAIT)
    const callsBefore = calls.length

    const dims = h.result.current.job!.dimensions.map((d) => (d.key === 'stability' ? { ...d, enabled: true } : d))
    await act(async () => {
      await h.result.current.jobsApi.saveDimensions(h.result.current.job!, dims)
    })
    await waitFor(() => expect(calls.length).toBe(callsBefore + 2), WAIT)
    await waitFor(
      () => expect(h.result.current.cands.ranked.every((r) => r.candidate.scores.stability !== undefined && r.status === 'done')).toBe(true),
      WAIT,
    )
    for (const call of calls.slice(callsBefore)) expect(requestedDimensions(call.user)).toEqual(['stability'])
    expect(calls.length).toBe(callsBefore + 2)
  })

  test('editing the JD marks everyone stale with no model call; rescoreAll scores them again', async () => {
    const { llm, calls } = recordingLlm()
    const h = setup(makeBackend(llm))
    await openNewJob(h)
    await upload(h, twoFiles())
    await waitFor(allIn(h, 'done', 2), WAIT)
    const callsBefore = calls.length

    await act(async () => {
      await h.result.current.jobsApi.saveJd(h.result.current.job!, `${JD} 熟悉 SQL。`)
    })
    await waitFor(allIn(h, 'stale', 2), WAIT)
    await new Promise((r) => setTimeout(r, 50))
    expect(calls.length).toBe(callsBefore)
    expect(h.result.current.cands.progress).toEqual({ done: 0, total: 0 })

    act(() => h.result.current.cands.rescoreAll())
    await waitFor(allIn(h, 'done', 2), WAIT)
    expect(calls.length).toBe(callsBefore + 2)
    expect(h.result.current.cands.ranked.every((r) => r.candidate.scoredJdVersion === h.result.current.job!.jdVersion)).toBe(true)
  })

  test('a whitespace-only JD edit leaves everyone done', async () => {
    const { llm, calls } = recordingLlm()
    const h = setup(makeBackend(llm))
    await openNewJob(h)
    await upload(h, twoFiles())
    await waitFor(allIn(h, 'done', 2), WAIT)
    const callsBefore = calls.length
    await act(async () => {
      await h.result.current.jobsApi.saveJd(h.result.current.job!, `${JD}\n\n`)
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(statuses(h)).toEqual(['done', 'done'])
    expect(calls.length).toBe(callsBefore)
  })

  test('a second upload of the same file name is reported as skipped and adds nothing', async () => {
    const { llm, calls } = recordingLlm()
    const h = setup(makeBackend(llm))
    await openNewJob(h)
    await upload(h, [fixtureFile('sample.pdf')])
    await waitFor(allIn(h, 'done', 1), WAIT)
    const callsBefore = calls.length
    const { skipped } = await upload(h, [fixtureFile('sample.pdf')])
    expect(skipped).toEqual(['sample.pdf'])
    expect(h.result.current.cands.ranked).toHaveLength(1)
    expect(calls.length).toBe(callsBefore)
  })

  test('an unreadable file shows up as a failed candidate and is never sent to the model', async () => {
    const { llm, calls } = recordingLlm()
    const h = setup(makeBackend(llm))
    await openNewJob(h)
    await upload(h, [fixtureFile('legacy.doc')])
    expect(statuses(h)).toEqual(['failed'])
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toHaveLength(0)
  })

  test('uploading before the list has loaded is refused with a message', async () => {
    const backend = makeBackend()
    const realList = backend.storage.listCandidates.bind(backend.storage)
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    backend.storage.listCandidates = async (id) => {
      await gate
      return realList(id)
    }
    const h = setup(backend)
    let job!: Job
    await act(async () => {
      job = await h.result.current.jobsApi.createJob('岗位')
    })
    h.rerender({ jobId: job.id })
    await act(async () => {
      await expect(h.result.current.cands.upload(twoFiles())).rejects.toThrow('还在加载')
    })
    await act(async () => open())
    await waitFor(() => expect(h.result.current.cands.loading).toBe(false), WAIT)
  })
})

describe('useCandidates: failures, retry, remove', () => {
  test('a candidate whose scoring failed can be retried and then finishes', async () => {
    const { llm, calls } = scripted(['坏', '坏', '坏', (user) => validReply(requestedDimensions(user))])
    const h = setup(makeBackend(llm))
    await openNewJob(h)
    await upload(h, [fixtureFile('sample.pdf')])
    await waitFor(allIn(h, 'failed', 1), WAIT)
    expect(calls).toHaveLength(3)
    expect(h.result.current.cands.ranked[0].candidate.error).toMatch(/评分失败/)

    act(() => h.result.current.cands.retry(h.result.current.cands.ranked[0].candidate.id))
    await waitFor(allIn(h, 'done', 1), WAIT)
    expect(calls).toHaveLength(4)
    expect(h.result.current.cands.ranked[0].candidate.error).toBeUndefined()
  })

  test('retry does not overwrite a result a colleague has saved since this page last looked', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    await openNewJob(h)
    const failed = makeCandidate({ jobId: h.result.current.job!.id, status: 'failed', error: '评分失败：x', resumeText: '使用 Excel 做财务分析', scoredJdVersion: h.result.current.job!.jdVersion })
    await backend.storage.saveCandidate(failed)
    h.rerender({ jobId: null })
    h.rerender({ jobId: h.result.current.jobsApi.jobs[0].id })
    await waitFor(allIn(h, 'failed', 1), WAIT)
    // a colleague retries it from their window and it finishes
    const theirs: Candidate = { ...failed, status: 'done', error: undefined, summary: '同事的结果', scores: { education: okScore(8), skills: okScore(8), domain_fit: okScore(8), experience: okScore(8), achievements: okScore(8) } }
    delete theirs.error
    await backend.storage.saveCandidate(theirs)
    act(() => h.result.current.cands.retry(failed.id))
    await new Promise((r) => setTimeout(r, 80))
    const stored = await backend.storage.getCandidate(failed.id)
    expect(stored).toMatchObject({ status: 'done', summary: '同事的结果' })
    await waitFor(allIn(h, 'done', 1), WAIT) // and this page shows what is stored now
  })

  test('retry does not bring back a candidate deleted from another window', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    await openNewJob(h)
    const failed = makeCandidate({ jobId: h.result.current.job!.id, status: 'failed', error: '评分失败：x', resumeText: '含手机号 13800000000' })
    await backend.storage.saveCandidate(failed)
    h.rerender({ jobId: null })
    h.rerender({ jobId: h.result.current.jobsApi.jobs[0].id })
    await waitFor(allIn(h, 'failed', 1), WAIT)
    await backend.storage.deleteCandidate(failed.id) // the colleague's window
    act(() => h.result.current.cands.retry(failed.id))
    await new Promise((r) => setTimeout(r, 80))
    expect(await backend.storage.getCandidate(failed.id)).toBeNull()
    await waitFor(() => expect(h.result.current.cands.ranked).toHaveLength(0), WAIT) // gone from this page too
  })

  test('retry does nothing for a candidate that has not failed', async () => {
    const { llm, calls } = recordingLlm()
    const h = setup(makeBackend(llm))
    await openNewJob(h)
    await upload(h, [fixtureFile('sample.pdf')])
    await waitFor(allIn(h, 'done', 1), WAIT)
    const callsBefore = calls.length
    act(() => h.result.current.cands.retry(h.result.current.cands.ranked[0].candidate.id))
    act(() => h.result.current.cands.retry('ghost'))
    await new Promise((r) => setTimeout(r, 50))
    expect(calls.length).toBe(callsBefore)
    expect(statuses(h)).toEqual(['done'])
  })

  test('remove deletes the candidate from the list and from storage', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    const job = await openNewJob(h)
    await upload(h, twoFiles())
    await waitFor(allIn(h, 'done', 2), WAIT)
    const [first] = h.result.current.cands.ranked
    await act(async () => {
      await h.result.current.cands.remove(first.candidate.id)
    })
    expect(h.result.current.cands.ranked).toHaveLength(1)
    expect(await backend.storage.getCandidate(first.candidate.id)).toBeNull()
    expect(await backend.storage.listCandidates(job.id)).toHaveLength(1)
  })

  test('removing a candidate that is being scored stops its call and nothing brings it back', async () => {
    let started = 0
    let aborted = 0
    const hanging: LLMClient = {
      complete: (_s, _u, o) =>
        new Promise((_resolve, reject) => {
          started++
          o?.signal?.addEventListener(
            'abort',
            () => {
              aborted++
              reject(abortError())
            },
            { once: true },
          )
        }),
    }
    const backend = makeBackend(hanging)
    const h = setup(backend)
    const job = await openNewJob(h)
    await upload(h, [fixtureFile('sample.pdf')])
    await waitFor(() => expect(started).toBe(1), WAIT)
    await act(async () => {
      await h.result.current.cands.remove(h.result.current.cands.ranked[0].candidate.id)
    })
    expect(aborted).toBe(1)
    expect(h.result.current.cands.ranked).toEqual([])
    await new Promise((r) => setTimeout(r, 50))
    expect(await backend.storage.listCandidates(job.id)).toEqual([])
    expect(h.result.current.cands.progress).toEqual({ done: 0, total: 0 })
  })

  test('a failing delete rejects and leaves the candidate in the list', async () => {
    const backend = makeBackend()
    const h = setup(backend)
    await openNewJob(h)
    await upload(h, [fixtureFile('sample.pdf')])
    await waitFor(allIn(h, 'done', 1), WAIT)
    backend.storage.deleteCandidate = async () => {
      throw new Error('delete refused')
    }
    await act(async () => {
      await expect(h.result.current.cands.remove(h.result.current.cands.ranked[0].candidate.id)).rejects.toThrow('delete refused')
    })
    expect(h.result.current.cands.ranked).toHaveLength(1)
  })
})

describe('useCandidates: opening a job', () => {
  async function seedJob(backend: Backend, over: Partial<Candidate>[]): Promise<{ job: Job; ids: string[] }> {
    const job = makeJob({ jd: JD, jdVersion: 1 })
    await backend.storage.saveJob(job)
    const ids: string[] = []
    for (const o of over) {
      const c = makeCandidate({ jobId: job.id, status: 'scoring', resumeText: '林晓雯\n使用 Excel 做财务分析与预算编制', scoredJdVersion: 1, ...o })
      await backend.storage.saveCandidate(c)
      ids.push(c.id)
    }
    return { job, ids }
  }

  test('candidates a colleague left unfinished are picked up when the job is opened', async () => {
    const { llm, calls } = recordingLlm()
    const backend = makeBackend(llm)
    const { job } = await seedJob(backend, [{}, {}, { status: 'done', scores: { education: okScore(5), domain_fit: okScore(5), experience: okScore(5), skills: okScore(5), achievements: okScore(5) } }])
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.jobs).toHaveLength(1), WAIT)
    h.rerender({ jobId: job.id })
    await waitFor(allIn(h, 'done', 3), WAIT)
    expect(calls).toHaveLength(2)
  })

  test('a candidate a colleague claimed a minute ago is left to them', async () => {
    const { llm, calls } = recordingLlm()
    const backend = makeBackend(llm)
    const { job } = await seedJob(backend, [{ scoringBy: 'bob', scoringStartedAt: Date.now() - 60_000 }])
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.jobs).toHaveLength(1), WAIT)
    h.rerender({ jobId: job.id })
    await waitFor(() => expect(h.result.current.cands.loading).toBe(false), WAIT)
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toHaveLength(0)
    expect(statuses(h)).toEqual(['scoring'])
  })

  test('a candidate left stale by an earlier JD edit is not scored until rescoreAll', async () => {
    const { llm, calls } = recordingLlm()
    const backend = makeBackend(llm)
    const full = { education: okScore(5), domain_fit: okScore(5), experience: okScore(5), skills: okScore(5), achievements: okScore(5) }
    const { job } = await seedJob(backend, [{ status: 'done', scoredJdVersion: 0, scores: full }])
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.jobs).toHaveLength(1), WAIT)
    h.rerender({ jobId: job.id })
    await waitFor(allIn(h, 'stale', 1), WAIT)
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toHaveLength(0)
    act(() => h.result.current.cands.rescoreAll())
    await waitFor(allIn(h, 'done', 1), WAIT)
    expect(calls).toHaveLength(1)
  })

  test('switching to another job stops the first job’s queue and puts its candidate back', async () => {
    let started = 0
    let aborted = 0
    const hanging: LLMClient = {
      complete: (_s, _u, o) =>
        new Promise((_resolve, reject) => {
          started++
          o?.signal?.addEventListener(
            'abort',
            () => {
              aborted++
              reject(abortError())
            },
            { once: true },
          )
        }),
    }
    const backend = makeBackend(hanging)
    const first = await seedJob(backend, [{}])
    const second = await seedJob(backend, [])
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.jobs).toHaveLength(2), WAIT)
    h.rerender({ jobId: first.job.id })
    await waitFor(() => expect(started).toBe(1), WAIT)

    h.rerender({ jobId: second.job.id })
    await waitFor(() => expect(aborted).toBe(1), WAIT)
    await waitFor(() => expect(h.result.current.cands.loading).toBe(false), WAIT)
    expect(h.result.current.cands.ranked).toEqual([])
    await waitFor(async () => {
      const saved = await backend.storage.getCandidate(first.ids[0])
      expect(saved?.status).toBe('scoring')
      expect(saved?.scoringBy).toBeUndefined()
    }, WAIT)
  })

  test('unmounting stops the queue', async () => {
    let aborted = 0
    let started = 0
    const hanging: LLMClient = {
      complete: (_s, _u, o) =>
        new Promise((_resolve, reject) => {
          started++
          o?.signal?.addEventListener(
            'abort',
            () => {
              aborted++
              reject(abortError())
            },
            { once: true },
          )
        }),
    }
    const backend = makeBackend(hanging)
    const { job } = await seedJob(backend, [{}])
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.jobs).toHaveLength(1), WAIT)
    h.rerender({ jobId: job.id })
    await waitFor(() => expect(started).toBe(1), WAIT)
    h.unmount()
    await waitFor(() => expect(aborted).toBe(1), WAIT)
  })

  test('a storage error while loading candidates is reported through error', async () => {
    const backend = makeBackend()
    const { job } = await seedJob(backend, [])
    backend.storage.listCandidates = async () => {
      throw new Error('cannot read')
    }
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.jobs).toHaveLength(1), WAIT)
    h.rerender({ jobId: job.id })
    await waitFor(() => expect(h.result.current.cands.error).toBe('cannot read'), WAIT)
  })

  test('no job selected: nothing to show and nothing running', async () => {
    const h = setup(makeBackend())
    await waitFor(() => expect(h.result.current.jobsApi.loading).toBe(false), WAIT)
    expect(h.result.current.cands.ranked).toEqual([])
    expect(h.result.current.cands.loading).toBe(false)
    expect(h.result.current.cands.progress).toEqual({ done: 0, total: 0 })
  })
})

describe('useCandidates: highlight', () => {
  test('a candidate that just finished is highlighted for 3 seconds, then not', async () => {
    const delays: Array<{ fn: () => void; ms: number }> = []
    const realSetTimeout = globalThis.setTimeout
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 3000) {
        delays.push({ fn, ms })
        return 0
      }
      return (realSetTimeout as unknown as (...a: unknown[]) => unknown)(fn, ms, ...rest)
    }) as unknown as typeof setTimeout)
    try {
      const h = setup(makeBackend())
      await openNewJob(h)
      await upload(h, [fixtureFile('sample.pdf')])
      await waitFor(allIn(h, 'done', 1), WAIT)
      const id = h.result.current.cands.ranked[0].candidate.id
      expect(h.result.current.cands.highlightIds.has(id)).toBe(true)
      expect(delays).toHaveLength(1)
      act(() => delays[0].fn())
      expect(h.result.current.cands.highlightIds.has(id)).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  test('a candidate that arrives already done is not highlighted', async () => {
    const backend = makeBackend()
    const job = makeJob({ jd: JD })
    await backend.storage.saveJob(job)
    await backend.storage.saveCandidate(
      makeCandidate({
        jobId: job.id,
        status: 'done',
        scoredJdVersion: job.jdVersion,
        scores: { education: okScore(5), domain_fit: okScore(5), experience: okScore(5), skills: okScore(5), achievements: okScore(5) },
      }),
    )
    const h = setup(backend)
    await waitFor(() => expect(h.result.current.jobsApi.jobs).toHaveLength(1), WAIT)
    h.rerender({ jobId: job.id })
    await waitFor(allIn(h, 'done', 1), WAIT)
    expect(h.result.current.cands.highlightIds.size).toBe(0)
  })
})

describe('dimension keys in scores', () => {
  test('after scoring, every enabled dimension has a score on every candidate', async () => {
    const h = setup(makeBackend())
    const job = await openNewJob(h)
    await upload(h, twoFiles())
    await waitFor(allIn(h, 'done', 2), WAIT)
    const enabled = job.dimensions.filter((d) => d.enabled).map((d) => d.key as DimensionKey)
    for (const r of h.result.current.cands.ranked) {
      expect(Object.keys(r.candidate.scores).sort()).toEqual([...enabled].sort())
      expect(r.complete).toBe(true)
    }
  })
})
