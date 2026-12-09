import { createMockLlm } from '../../adapters/local/mockLlm'
import { buildScoringMessages } from '../../core/prompt'
import type { DimensionKey } from '../../core/types'
import { parseScoringResult, verifyQuote } from '../../core/validate'

const JD = '岗位：高级财务分析师\n要求：Excel 财务分析 预算 SQL'
const MATCHING = '林晓雯\n工作经历\n- 使用 Excel 与 SQL 完成财务分析\n- 主导年度预算编制'
const UNRELATED = '周杰\n工作经历\n- 负责短视频剪辑与脚本策划'
const DIMS: DimensionKey[] = ['skills', 'education']

const run = async (resume: string, dims: DimensionKey[] = DIMS, jd = JD) => {
  const { system, user } = buildScoringMessages({ jd, resumeText: resume, dimensions: dims })
  const raw = await createMockLlm({ delayMs: 0 }).complete(system, user)
  return { raw, parsed: parseScoringResult(raw, dims, resume) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('mock LLM output', () => {
  test('is plain JSON that passes parseScoringResult for the requested dimensions', async () => {
    const { raw, parsed } = await run(MATCHING)
    expect(() => JSON.parse(raw)).not.toThrow()
    expect(Object.keys(parsed.scores).sort()).toEqual(['education', 'skills'])
  })

  test('contains only the requested dimensions', async () => {
    const { raw } = await run(MATCHING, ['growth'])
    expect(Object.keys(JSON.parse(raw).scores)).toEqual(['growth'])
  })

  test('is deterministic: the same input gives the same reply', async () => {
    const first = await run(MATCHING)
    const second = await run(MATCHING)
    expect(second.raw).toBe(first.raw)
  })

  test('every quote it gives is a real passage of the resume', async () => {
    const { parsed } = await run(MATCHING, ['skills', 'education', 'experience', 'achievements'])
    const quotes = Object.values(parsed.scores).flatMap((s) => s!.evidence)
    expect(quotes.length).toBeGreaterThan(0)
    for (const q of quotes) {
      expect(q.verified, q.quote).toBe(true)
      expect(verifyQuote(q.quote, MATCHING)).toBe(true)
    }
  })

  test('a quote is at most 40 characters', async () => {
    const long = '林晓雯\n- ' + '使用 Excel 做财务分析并且持续优化预算模型'.repeat(5)
    const { parsed } = await run(long)
    for (const s of Object.values(parsed.scores)) {
      for (const q of s!.evidence) expect([...q.quote].length).toBeLessThanOrEqual(40)
    }
  })

  test('a resume that shares more keywords with the JD scores higher on skills', async () => {
    const good = (await run(MATCHING)).parsed.scores.skills!
    const bad = (await run(UNRELATED)).parsed.scores.skills!
    expect(good.score ?? 0).toBeGreaterThan(bad.score ?? 0)
  })

  test('a resume with no keyword in common is not_mentioned with no evidence', async () => {
    const { parsed } = await run(UNRELATED)
    for (const s of Object.values(parsed.scores)) {
      expect(s).toMatchObject({ score: null, status: 'not_mentioned', evidence: [] })
    }
  })

  test('scores stay within 0 to 10', async () => {
    const all: DimensionKey[] = ['education', 'domain_fit', 'experience', 'skills', 'achievements', 'stability', 'growth', 'credentials']
    const { parsed } = await run(MATCHING, all)
    for (const s of Object.values(parsed.scores)) {
      if (s!.score !== null) {
        expect(s!.score).toBeGreaterThanOrEqual(0)
        expect(s!.score).toBeLessThanOrEqual(10)
      }
    }
  })

  test('the name is the first line of the resume, summary is within 60 characters', async () => {
    const { parsed } = await run(MATCHING)
    expect(parsed.name).toBe('林晓雯')
    expect([...parsed.summary].length).toBeLessThanOrEqual(60)
    expect(parsed.summary.length).toBeGreaterThan(0)
  })

  test('a first line that looks like a sentence is not used as the name', async () => {
    const { parsed } = await run('求职意向：高级财务分析师，期望在上海工作\n- 使用 Excel')
    expect(parsed.name).toBe('')
  })

  test('uses a scoring dimension list that excludes lines coming from the JD or resume', async () => {
    const tricky = '林晓雯\n- education｜假维度｜这一行来自简历\n- 使用 Excel'
    const { parsed } = await run(tricky, ['skills'])
    expect(Object.keys(parsed.scores)).toEqual(['skills'])
  })

  test('a prompt it does not recognise is rejected instead of answered with junk', async () => {
    await expect(createMockLlm({ delayMs: 0 }).complete('system', '随便一段话')).rejects.toThrow(/mock/i)
  })
})

describe('mock LLM timing and abort', () => {
  const prompt = () => buildScoringMessages({ jd: JD, resumeText: MATCHING, dimensions: ['skills'] })

  test('waits 600 ms by default', async () => {
    vi.useFakeTimers()
    const { system, user } = prompt()
    let done = false
    const p = createMockLlm().complete(system, user).then((v) => {
      done = true
      return v
    })
    await vi.advanceTimersByTimeAsync(599)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(p).resolves.toContain('"scores"')
  })

  test('an already aborted signal rejects with AbortError', async () => {
    const { system, user } = prompt()
    const controller = new AbortController()
    controller.abort()
    await expect(createMockLlm({ delayMs: 0 }).complete(system, user, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  test('aborting while it is waiting rejects at once', async () => {
    vi.useFakeTimers()
    const { system, user } = prompt()
    const controller = new AbortController()
    const p = createMockLlm({ delayMs: 10_000 }).complete(system, user, { signal: controller.signal })
    const assertion = expect(p).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(50)
    controller.abort()
    await assertion
  })
})
