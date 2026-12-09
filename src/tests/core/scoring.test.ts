import 'fake-indexeddb/auto'
import { RateLimitError, type LLMClient } from '../../adapters/types'
import { abortError } from '../../core/abort'
import { PARSE_ERROR_TEXT } from '../../core/parse'
import { dimensionsToScore, scoreCandidate } from '../../core/scoring'
import type { Candidate, Job } from '../../core/types'
import { dimsEnabled, makeCandidate, makeJob, okScore } from '../helpers/factories'
import { echoLlm, makeBackend, scripted, validReply, requestedDimensions } from '../helpers/backend'

const RESUME = '林晓雯\n性别：男\n使用 Excel 做财务分析\n主导年度预算编制\n电话：138-0000-0011'

function setup(opts: { job?: Partial<Job>; candidate?: Partial<Candidate>; llm?: LLMClient } = {}) {
  const backend = makeBackend(opts.llm)
  const job = makeJob({ id: 'job-s', jdVersion: 1, dimensions: dimsEnabled(['education', 'skills', 'stability']), ...opts.job })
  const candidate = makeCandidate({
    jobId: job.id,
    resumeText: RESUME,
    status: 'scoring',
    scoredJdVersion: job.jdVersion,
    ...opts.candidate,
  })
  return { backend, job, candidate }
}

describe('dimensionsToScore', () => {
  test('a new candidate gets every enabled dimension in dimension order', () => {
    const { job, candidate } = setup({ job: { dimensions: dimsEnabled(['stability', 'education', 'skills']) } })
    expect(dimensionsToScore(candidate, job)).toEqual(['education', 'skills', 'stability'])
  })

  test('with the same jdVersion only the dimensions without a score are returned', () => {
    const { job, candidate } = setup({
      candidate: { status: 'done', scores: { education: okScore(7), skills: okScore(4) } },
    })
    expect(dimensionsToScore(candidate, job)).toEqual(['stability'])
  })

  test('with a different jdVersion every enabled dimension is returned again', () => {
    const { job, candidate } = setup({
      job: { jdVersion: 2 },
      candidate: { status: 'done', scoredJdVersion: 1, scores: { education: okScore(7), skills: okScore(4), stability: okScore(5) } },
    })
    expect(dimensionsToScore(candidate, job)).toEqual(['education', 'skills', 'stability'])
  })

  test('disabled dimensions are never requested', () => {
    const { job, candidate } = setup({ job: { dimensions: dimsEnabled(['skills']) } })
    expect(dimensionsToScore(candidate, job)).toEqual(['skills'])
  })

  test('a not_mentioned score counts as scored', () => {
    const { job, candidate } = setup({
      candidate: {
        status: 'done',
        scores: { education: okScore(7), skills: { score: null, status: 'not_mentioned', reason: '', evidence: [] }, stability: okScore(5) },
      },
    })
    expect(dimensionsToScore(candidate, job)).toEqual([])
  })

  test('nothing to score when no dimension is enabled', () => {
    const { job, candidate } = setup({ job: { dimensions: dimsEnabled([]) } })
    expect(dimensionsToScore(candidate, job)).toEqual([])
  })
})

describe('scoreCandidate: a new candidate', () => {
  test('asks for every enabled dimension, stores scores and summary, and finishes as done', async () => {
    const { llm, calls } = echoLlm({ score: 8, summary: '经验贴合岗位。' })
    const { backend, job, candidate } = setup({
      job: { jdVersion: 3 },
      candidate: { scoredJdVersion: 3, scoringBy: 'alice', scoringStartedAt: 123 },
      llm,
    })
    await backend.storage.saveCandidate(candidate)

    const result = await scoreCandidate(candidate, job, backend)

    expect(calls).toHaveLength(1)
    expect(requestedDimensions(calls[0].user)).toEqual(['education', 'skills', 'stability'])
    expect(result.status).toBe('done')
    expect(result.scoredJdVersion).toBe(3)
    expect(result.summary).toBe('经验贴合岗位。')
    expect(Object.keys(result.scores).sort()).toEqual(['education', 'skills', 'stability'])
    expect(result.scores.skills).toMatchObject({ score: 8, status: 'ok' })
    expect(result.scoringBy).toBeUndefined()
    expect(result.scoringStartedAt).toBeUndefined()
    expect(result.error).toBeUndefined()
    expect(await backend.storage.getCandidate(candidate.id)).toEqual(result)
  })

  test('builds the prompt from the JD and the redacted resume', async () => {
    const { llm, calls } = echoLlm()
    const { backend, job, candidate } = setup({ job: { jd: '岗位：财务分析师，要求 Excel' }, llm })
    await scoreCandidate(candidate, job, backend)
    expect(calls[0].user).toContain('岗位：财务分析师，要求 Excel')
    expect(calls[0].user).toContain('使用 Excel 做财务分析')
    expect(calls[0].user).not.toContain('性别：男')
  })

  test('the model name replaces the file-name fallback when it is not empty', async () => {
    const { llm } = echoLlm({ name: '林晓雯' })
    const { backend, job, candidate } = setup({ candidate: { name: '文件名兜底' }, llm })
    expect((await scoreCandidate(candidate, job, backend)).name).toBe('林晓雯')
  })

  test('an empty model name keeps the existing name', async () => {
    const { llm } = echoLlm({ name: '' })
    const { backend, job, candidate } = setup({ candidate: { name: '文件名兜底' }, llm })
    expect((await scoreCandidate(candidate, job, backend)).name).toBe('文件名兜底')
  })

  test('an empty summary from the model keeps the existing summary', async () => {
    const { llm } = echoLlm({ summary: '' })
    const { backend, job, candidate } = setup({ candidate: { summary: '旧总结' }, llm })
    expect((await scoreCandidate(candidate, job, backend)).summary).toBe('旧总结')
  })

  test('marks quotes that are not in the resume as unverified', async () => {
    const reply = JSON.stringify({
      name: '',
      summary: 's',
      scores: {
        education: { score: 6, status: 'ok', reason: 'r', evidence: ['使用 Excel 做财务分析', '主导公司 IPO 上市'] },
        skills: { score: 6, status: 'ok', reason: 'r', evidence: ['主导年度预算编制'] },
        stability: { score: 6, status: 'ok', reason: 'r', evidence: ['主导年度预算编制'] },
      },
    })
    const { llm } = scripted([reply])
    const { backend, job, candidate } = setup({ llm })
    const result = await scoreCandidate(candidate, job, backend)
    expect(result.scores.education?.evidence).toEqual([
      { quote: '使用 Excel 做财务分析', verified: true },
      { quote: '主导公司 IPO 上市', verified: false },
    ])
  })
})

describe('scoreCandidate: re-scoring', () => {
  test('a newly enabled dimension is the only one requested and the old scores are kept', async () => {
    const { llm, calls } = echoLlm({ score: 9 })
    const { backend, job, candidate } = setup({
      candidate: { status: 'done', scores: { education: okScore(7, 'old-edu'), skills: okScore(4, 'old-skills') } },
      llm,
    })
    const result = await scoreCandidate(candidate, job, backend)
    expect(requestedDimensions(calls[0].user)).toEqual(['stability'])
    expect(result.scores.education).toEqual(okScore(7, 'old-edu'))
    expect(result.scores.skills).toEqual(okScore(4, 'old-skills'))
    expect(result.scores.stability).toMatchObject({ score: 9, status: 'ok' })
    expect(result.status).toBe('done')
  })

  test('a score on a disabled dimension is kept when the JD has not changed', async () => {
    const { llm } = echoLlm()
    const { backend, job, candidate } = setup({
      candidate: { status: 'done', scores: { education: okScore(7), skills: okScore(4), growth: okScore(6, 'kept') } },
      llm,
    })
    const result = await scoreCandidate(candidate, job, backend)
    expect(result.scores.growth).toEqual(okScore(6, 'kept'))
  })

  test('a changed jdVersion asks for every enabled dimension and replaces all old scores', async () => {
    const { llm, calls } = echoLlm({ score: 9 })
    const { backend, job, candidate } = setup({
      job: { jdVersion: 2 },
      candidate: {
        status: 'done',
        scoredJdVersion: 1,
        scores: { education: okScore(3, 'old'), skills: okScore(3, 'old'), stability: okScore(3, 'old'), growth: okScore(6, 'old-growth') },
      },
      llm,
    })
    const result = await scoreCandidate(candidate, job, backend)
    expect(requestedDimensions(calls[0].user)).toEqual(['education', 'skills', 'stability'])
    expect(result.scores.education).toMatchObject({ score: 9 })
    expect(result.scores.growth).toBeUndefined()
    expect(result.scoredJdVersion).toBe(2)
  })

  test('nothing to score → no model call, and the candidate is marked done', async () => {
    const { llm, calls } = echoLlm()
    const { backend, job, candidate } = setup({
      job: { dimensions: dimsEnabled([]) },
      candidate: { scoringBy: 'alice', scoringStartedAt: 5 },
      llm,
    })
    await backend.storage.saveCandidate(candidate) // the queue has claimed it: the lease is in the store
    const result = await scoreCandidate(candidate, job, backend)
    expect(calls).toHaveLength(0)
    expect(result).toMatchObject({ status: 'done', scoredJdVersion: job.jdVersion })
    expect(result.scoringBy).toBeUndefined()
    expect((await backend.storage.getCandidate(candidate.id))?.status).toBe('done')
  })

  test('nothing to score but an older jdVersion → old scores are dropped', async () => {
    const { llm } = echoLlm()
    const { backend, job, candidate } = setup({
      job: { jdVersion: 2, dimensions: dimsEnabled([]) },
      candidate: { status: 'done', scoredJdVersion: 1, scores: { education: okScore(7) } },
      llm,
    })
    const result = await scoreCandidate(candidate, job, backend)
    expect(result.scores).toEqual({})
    expect(result.scoredJdVersion).toBe(2)
  })
})

describe('scoreCandidate: failures end as failed, never stuck in scoring', () => {
  test('three invalid replies in a row → failed with a Chinese message, three calls made', async () => {
    const { llm, calls } = scripted(['这不是 JSON'])
    const { backend, job, candidate } = setup({ candidate: { scoringBy: 'alice', scoringStartedAt: 5 }, llm })
    await backend.storage.saveCandidate(candidate) // the queue has claimed it: the lease is in the store
    const result = await scoreCandidate(candidate, job, backend)
    expect(calls).toHaveLength(3)
    expect(result.status).toBe('failed')
    expect(result.error).toMatch(/评分失败/)
    expect(result.error).toMatch(/[一-龥]/)
    expect(result.scoringBy).toBeUndefined()
    expect(result.scoringStartedAt).toBeUndefined()
    expect(await backend.storage.getCandidate(candidate.id)).toEqual(result)
  })

  test('two invalid replies and then a valid one → done after three calls', async () => {
    const { llm, calls } = scripted(['坏的', '{"oops":1}', (user) => validReply(requestedDimensions(user))])
    const { backend, job, candidate } = setup({ llm })
    const result = await scoreCandidate(candidate, job, backend)
    expect(calls).toHaveLength(3)
    expect(result.status).toBe('done')
  })

  test('a reply that misses a requested dimension is retried like invalid JSON', async () => {
    const { llm, calls } = scripted([validReply(['education']), (user) => validReply(requestedDimensions(user))])
    const { backend, job, candidate } = setup({ llm })
    const result = await scoreCandidate(candidate, job, backend)
    expect(calls).toHaveLength(2)
    expect(result.status).toBe('done')
  })

  test('a failure keeps the scores and scoredJdVersion the candidate already had', async () => {
    const { llm } = scripted(['坏的'])
    const { backend, job, candidate } = setup({
      candidate: { status: 'done', scoredJdVersion: 1, scores: { education: okScore(7) }, summary: '旧总结' },
      llm,
    })
    const result = await scoreCandidate(candidate, job, backend)
    expect(result.status).toBe('failed')
    expect(result.scores).toEqual({ education: okScore(7) })
    expect(result.scoredJdVersion).toBe(1)
    expect(result.summary).toBe('旧总结')
  })

  test('any other error (network) is not retried and is reported with its message', async () => {
    const { llm, calls } = scripted([new Error('network down')])
    const { backend, job, candidate } = setup({ llm })
    const result = await scoreCandidate(candidate, job, backend)
    expect(calls).toHaveLength(1)
    expect(result.status).toBe('failed')
    expect(result.error).toContain('network down')
  })

  test('an error with no message still gets a readable text', async () => {
    const { llm } = scripted([new Error('')])
    const { backend, job, candidate } = setup({ llm })
    const result = await scoreCandidate(candidate, job, backend)
    expect(result.status).toBe('failed')
    expect(result.error).toMatch(/评分失败/)
    expect(result.error!.length).toBeGreaterThan('评分失败：'.length)
  })

  test('being rate limited again and again fails with a message about calling too often', async () => {
    const { llm, calls } = scripted([new RateLimitError(1)])
    const { backend, job, candidate } = setup({ llm })
    const result = await scoreCandidate(candidate, job, backend)
    expect(calls).toHaveLength(6)
    expect(result.status).toBe('failed')
    expect(result.error).toMatch(/频繁/)
  })

  test('a candidate with no resume text is failed without calling the model, keeping its parse error', async () => {
    const { llm, calls } = echoLlm()
    const { backend, job, candidate } = setup({
      candidate: { resumeText: '', status: 'failed', error: PARSE_ERROR_TEXT.unsupported_type },
      llm,
    })
    const result = await scoreCandidate({ ...candidate, status: 'scoring' }, job, backend)
    expect(calls).toHaveLength(0)
    expect(result.status).toBe('failed')
    expect(result.error).toBe(PARSE_ERROR_TEXT.unsupported_type)
  })

  test('an empty resume with no earlier error is reported as having no text', async () => {
    const { llm, calls } = echoLlm()
    const { backend, job, candidate } = setup({ candidate: { resumeText: '  \n ' }, llm })
    const result = await scoreCandidate(candidate, job, backend)
    expect(calls).toHaveLength(0)
    expect(result).toMatchObject({ status: 'failed', error: PARSE_ERROR_TEXT.no_text })
  })
})

describe('scoreCandidate: cancelling', () => {
  test('an already aborted signal rejects with AbortError before any model call', async () => {
    const { llm, calls } = echoLlm()
    const { backend, job, candidate } = setup({ llm })
    await backend.storage.saveCandidate(candidate)
    const controller = new AbortController()
    controller.abort()
    await expect(scoreCandidate(candidate, job, backend, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(0)
    expect(await backend.storage.getCandidate(candidate.id)).toEqual(candidate)
  })

  test('aborting while the model is answering rejects with AbortError and writes nothing', async () => {
    const controller = new AbortController()
    let started = false
    const hanging: LLMClient = {
      complete: (_s, _u, o) =>
        new Promise((_resolve, reject) => {
          started = true
          o?.signal?.addEventListener('abort', () => reject(abortError()), { once: true })
        }),
    }
    const { backend, job, candidate } = setup({ llm: hanging })
    await backend.storage.saveCandidate(candidate)
    const pending = scoreCandidate(candidate, job, backend, { signal: controller.signal })
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    while (!started) await new Promise((r) => setTimeout(r, 1))
    controller.abort()
    await assertion
    expect(await backend.storage.getCandidate(candidate.id)).toEqual(candidate)
  })

  test('a reply that arrives after the abort is thrown away, not saved', async () => {
    const controller = new AbortController()
    const lateLlm: LLMClient = {
      complete: async (_s, user) => {
        controller.abort()
        return validReply(requestedDimensions(user))
      },
    }
    const { backend, job, candidate } = setup({ llm: lateLlm })
    await backend.storage.saveCandidate(candidate)
    await expect(scoreCandidate(candidate, job, backend, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(await backend.storage.getCandidate(candidate.id)).toEqual(candidate)
  })
})

describe('scoreCandidate: writing under a lease', () => {
  test('a candidate carrying a lease is saved only while the store still holds that lease', async () => {
    const { llm } = echoLlm({ score: 4 })
    const { backend, job, candidate } = setup({ candidate: { scoringBy: 'alice', scoringStartedAt: 5 }, llm })
    await backend.storage.saveCandidate({ ...candidate, scoringBy: 'bob', scoringStartedAt: 900, summary: 'bob 的结果' })
    await expect(scoreCandidate(candidate, job, backend)).rejects.toMatchObject({ name: 'LeaseLostError' })
    expect((await backend.storage.getCandidate(candidate.id))?.summary).toBe('bob 的结果')
  })

  test('the same holds for a failed result: it does not overwrite the new owner either', async () => {
    const { llm } = scripted(['这不是 JSON'])
    const { backend, job, candidate } = setup({ candidate: { scoringBy: 'alice', scoringStartedAt: 5 }, llm })
    await backend.storage.saveCandidate({ ...candidate, scoringBy: 'bob', scoringStartedAt: 900, status: 'done' })
    await expect(scoreCandidate(candidate, job, backend)).rejects.toMatchObject({ name: 'LeaseLostError' })
    expect((await backend.storage.getCandidate(candidate.id))?.status).toBe('done')
  })
})

describe('scoreCandidate: a storage failure is not a scoring failure', () => {
  test('when saving the finished scores fails the error is thrown and no "failed" copy is written', async () => {
    const { llm } = echoLlm()
    const { backend, job, candidate } = setup({ llm })
    const written: string[] = []
    backend.storage.saveCandidate = async (c) => {
      written.push(c.status)
      if (c.status === 'done') throw new Error('disk full')
    }
    await expect(scoreCandidate(candidate, job, backend)).rejects.toThrow('disk full')
    expect(written).toEqual(['done'])
  })
})
