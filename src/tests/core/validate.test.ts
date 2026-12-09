import { ValidationError, extractJson, parseScoringResult, verifyQuote } from '../../core/validate'
import type { DimensionKey } from '../../core/types'

const RESUME = '林晓雯\n2016.09-2018.06  复旦大学  金融硕士\n- 使用 SQL 与 Power BI 搭建经营看板\n年化节约成本 1,200 万元'
const REQUESTED: DimensionKey[] = ['education', 'skills']

const entry = (over: Record<string, unknown> = {}) => ({
  score: 9,
  status: 'ok',
  reason: '专业对口',
  evidence: ['复旦大学 金融硕士'],
  ...over,
})

const payload = (over: Record<string, unknown> = {}) => ({
  name: '林晓雯',
  summary: '财务分析经验完整。',
  scores: { education: entry(), skills: entry({ score: 8, evidence: ['使用 SQL 与 Power BI 搭建经营看板'] }) },
  ...over,
})

const parse = (value: unknown, requested: DimensionKey[] = REQUESTED) =>
  parseScoringResult(typeof value === 'string' ? value : JSON.stringify(value), requested, RESUME)

describe('extractJson', () => {
  test('parses plain JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 })
  })

  test('strips a ```json code fence', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
  })

  test('finds the object when the text before it contains braces', () => {
    expect(extractJson('按 {JD} 评分，结果如下：{"a":1}')).toEqual({ a: 1 })
  })

  test('finds the object when the text after it contains braces', () => {
    expect(extractJson('{"a":1}\n注：以上为 {参考}')).toEqual({ a: 1 })
  })

  test('braces inside a string value do not end the object early', () => {
    expect(extractJson('结果：{"reason":"用 } 和 { 表示","a":1} 完毕')).toEqual({ reason: '用 } 和 { 表示', a: 1 })
  })

  test('an escaped quote inside a string does not end the string', () => {
    expect(extractJson('说明 {"q":"他说\\"好{\\"","a":1}')).toEqual({ q: '他说"好{"', a: 1 })
  })

  test('with two objects the one that holds the scores wins', () => {
    expect(extractJson('示例 {"scores":{}} 实际 {"scores":{"a":1}}')).toEqual({ scores: { a: 1 } })
  })

  test('strips a code fence without a language tag', () => {
    expect(extractJson('```\n{"a":1}\n```')).toEqual({ a: 1 })
  })

  test('finds the object after an introductory sentence', () => {
    expect(extractJson('好的，以下是结果：\n{"a":1}')).toEqual({ a: 1 })
  })

  test('finds the object when text follows it', () => {
    expect(extractJson('{"a":{"b":2}}\n以上就是评分。')).toEqual({ a: { b: 2 } })
  })

  test('keeps braces that sit inside string values', () => {
    expect(extractJson('{"a":"}{"}')).toEqual({ a: '}{' })
  })

  test.each(['', '没有任何 JSON', '{"a":', '```json\n{oops}\n```'])('throws ValidationError for %j', (raw) => {
    expect(() => extractJson(raw)).toThrow(ValidationError)
  })
})

describe('verifyQuote', () => {
  test('ignores whitespace on both sides', () => {
    expect(verifyQuote('主笔 2018—2020 连续三届', '主笔2018—2020连续三届"智慧交通…')).toBe(true)
  })

  test('matches across a line break introduced by PDF extraction', () => {
    expect(verifyQuote('主笔2018—2020连续三届', '主笔2018—\n2020连续　三届')).toBe(true)
  })

  test('is false for a sentence that is not in the resume', () => {
    expect(verifyQuote('主导公司 IPO 上市', RESUME)).toBe(false)
  })

  test('is false for an empty or whitespace-only quote', () => {
    expect(verifyQuote('', RESUME)).toBe(false)
    expect(verifyQuote(' \n ', RESUME)).toBe(false)
  })

  test('is false for a quote that stitches two separate passages together', () => {
    expect(verifyQuote('复旦大学金融硕士使用 SQL', RESUME)).toBe(false)
  })
})

describe('parseScoringResult', () => {
  test('parses a valid response and verifies each quote against the resume', () => {
    const r = parse(payload())
    expect(r.name).toBe('林晓雯')
    expect(r.summary).toBe('财务分析经验完整。')
    expect(r.scores.education).toEqual({
      score: 9,
      status: 'ok',
      reason: '专业对口',
      evidence: [{ quote: '复旦大学 金融硕士', verified: true }],
    })
    expect(r.scores.skills?.score).toBe(8)
  })

  test('parses a response wrapped in a ```json code fence', () => {
    const r = parse('```json\n' + JSON.stringify(payload()) + '\n```')
    expect(r.scores.education?.score).toBe(9)
  })

  test('parses a response preceded by an introductory sentence', () => {
    const r = parse('好的，以下是结果：' + JSON.stringify(payload()))
    expect(r.scores.skills?.score).toBe(8)
  })

  test('keeps a quote that cannot be found in the resume, marked unverified', () => {
    const r = parse(payload({ scores: { education: entry({ evidence: ['复旦大学 金融硕士', '主导公司 IPO 上市'] }), skills: entry() } }))
    expect(r.scores.education?.evidence).toEqual([
      { quote: '复旦大学 金融硕士', verified: true },
      { quote: '主导公司 IPO 上市', verified: false },
    ])
  })

  test('throws ValidationError naming the dimension that is missing', () => {
    const body = payload({ scores: { education: entry() } })
    expect(() => parse(body)).toThrow(ValidationError)
    expect(() => parse(body)).toThrow(/skills/)
  })

  test('drops dimensions that were not requested without complaining', () => {
    const r = parse(payload({ scores: { education: entry(), skills: entry(), growth: entry() } }))
    expect(Object.keys(r.scores).sort()).toEqual(['education', 'skills'])
  })

  test.each([11, -1, 7.5, '7', true, {}, [8]])('rejects score %j', (score) => {
    expect(() => parse(payload({ scores: { education: entry({ score }), skills: entry() } }))).toThrow(ValidationError)
  })

  test('rejects a missing score when the dimension is not marked not_mentioned', () => {
    const noScore = entry()
    delete (noScore as Partial<typeof noScore>).score
    expect(() => parse(payload({ scores: { education: noScore, skills: entry() } }))).toThrow(/education/)
  })

  test('accepts the boundary scores 0 and 10, and keeps 0 as a real score', () => {
    const r = parse(payload({ scores: { education: entry({ score: 0 }), skills: entry({ score: 10 }) } }))
    expect(r.scores.education).toMatchObject({ score: 0, status: 'ok' })
    expect(r.scores.skills).toMatchObject({ score: 10, status: 'ok' })
  })

  test('a not_mentioned dimension that still carries a score is normalised to score null', () => {
    const r = parse(payload({ scores: { education: entry({ status: 'not_mentioned', score: 6 }), skills: entry() } }))
    expect(r.scores.education).toMatchObject({ score: null, status: 'not_mentioned' })
  })

  test('a null score whose status is not not_mentioned is normalised to not_mentioned', () => {
    const r = parse(payload({ scores: { education: entry({ status: 'ok', score: null, evidence: [] }), skills: entry() } }))
    expect(r.scores.education).toMatchObject({ score: null, status: 'not_mentioned' })
  })

  test('a missing status with a valid score, reason and quote is treated as ok', () => {
    const noStatus = entry()
    delete (noStatus as Partial<typeof noStatus>).status
    const r = parse(payload({ scores: { education: noStatus, skills: entry() } }))
    expect(r.scores.education?.status).toBe('ok')
  })

  test('an unknown status is rejected, not read as ok', () => {
    expect(() => parse(payload({ scores: { education: entry({ status: 'banana' }), skills: entry() } }))).toThrow(ValidationError)
  })

  test('a score of 10 with no reason is rejected', () => {
    expect(() => parse(payload({ scores: { education: entry({ reason: '' }), skills: entry() } }))).toThrow(/理由/)
    expect(() => parse(payload({ scores: { education: entry({ reason: '   ' }), skills: entry() } }))).toThrow(ValidationError)
    const noReason = entry()
    delete (noReason as Partial<typeof noReason>).reason
    expect(() => parse(payload({ scores: { education: noReason, skills: entry() } }))).toThrow(ValidationError)
  })

  test('a score with no quote is rejected, because every score must point at the resume', () => {
    expect(() => parse(payload({ scores: { education: entry({ evidence: [] }), skills: entry() } }))).toThrow(/引用/)
    expect(() => parse(payload({ scores: { education: entry({ evidence: ['', '  ', 3] }), skills: entry() } }))).toThrow(ValidationError)
    const noEvidence = entry()
    delete (noEvidence as Partial<typeof noEvidence>).evidence
    expect(() => parse(payload({ scores: { education: noEvidence, skills: entry() } }))).toThrow(ValidationError)
  })

  test('not_mentioned needs neither a quote nor a reason', () => {
    const r = parse(payload({ scores: { education: { score: null, status: 'not_mentioned', evidence: [] }, skills: entry() } }))
    expect(r.scores.education).toMatchObject({ score: null, status: 'not_mentioned', reason: '', evidence: [] })
  })

  test('a quote that is not in the resume does not make the score invalid, it is marked unverified', () => {
    const r = parse(payload({ scores: { education: entry({ evidence: ['简历里没有这句话'] }), skills: entry() } }))
    expect(r.scores.education?.evidence).toEqual([{ quote: '简历里没有这句话', verified: false }])
  })

  test('keeps only the first 3 quotes and drops elements that are not non-empty strings', () => {
    const evidence = [1, '复旦大学 金融硕士', null, '', '  ', '使用 SQL', 'Power BI', '年化节约成本']
    const r = parse(payload({ scores: { education: entry({ evidence }), skills: entry() } }))
    expect(r.scores.education?.evidence.map((e) => e.quote)).toEqual(['复旦大学 金融硕士', '使用 SQL', 'Power BI'])
  })

  test('a missing or non-array evidence field becomes an empty list for a not_mentioned dimension', () => {
    const noEvidence = { score: null, status: 'not_mentioned' }
    const r = parse(payload({ scores: { education: noEvidence, skills: { ...noEvidence, evidence: '复旦大学' } } }))
    expect(r.scores.education?.evidence).toEqual([])
    expect(r.scores.skills?.evidence).toEqual([])
  })

  test('truncates a summary longer than 60 characters to exactly 60', () => {
    const r = parse(payload({ summary: '好'.repeat(75) }))
    expect([...r.summary]).toHaveLength(60)
  })

  test('a missing or non-string summary becomes an empty string', () => {
    expect(parse(payload({ summary: undefined })).summary).toBe('')
    expect(parse(payload({ summary: 42 })).summary).toBe('')
  })

  test('a missing name becomes an empty string and surrounding spaces are trimmed', () => {
    expect(parse(payload({ name: undefined })).name).toBe('')
    expect(parse(payload({ name: 7 })).name).toBe('')
    expect(parse(payload({ name: '   ' })).name).toBe('')
    expect(parse(payload({ name: '  林晓雯 ' })).name).toBe('林晓雯')
  })

  test('a missing reason on a not_mentioned dimension becomes an empty string', () => {
    const r = parse(payload({ scores: { education: { score: null, status: 'not_mentioned' }, skills: entry() } }))
    expect(r.scores.education?.reason).toBe('')
  })

  test.each([[null], [[]], [7], ['text']])('rejects a top-level value of %j', (value) => {
    expect(() => parse(JSON.stringify(value))).toThrow(ValidationError)
  })

  test('rejects a response without a scores object', () => {
    expect(() => parse({ name: 'x', summary: 'y' })).toThrow(/scores/)
    expect(() => parse({ name: 'x', summary: 'y', scores: [] })).toThrow(/scores/)
  })

  test('rejects a dimension entry that is not an object', () => {
    expect(() => parse(payload({ scores: { education: 9, skills: entry() } }))).toThrow(/education/)
    expect(() => parse(payload({ scores: { education: null, skills: entry() } }))).toThrow(/education/)
  })

  test('rejects text that is not JSON at all', () => {
    expect(() => parse('抱歉，我无法完成这个请求')).toThrow(ValidationError)
  })

  test('requesting no dimensions yields an empty scores object', () => {
    expect(parse(payload(), []).scores).toEqual({})
  })
})
