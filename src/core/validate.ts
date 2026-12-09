import { DIMENSIONS } from './dimensions'
import type { DimensionKey, DimensionScore, Evidence, ScoringResult } from './types'

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

const MAX_EVIDENCE = 3
const MAX_SUMMARY_CHARS = 60

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function tryParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

/** Parse the model's reply: plain JSON, a ```json fence, or the first `{` to the last `}`. */
export function extractJson(raw: string): unknown {
  const attempts: string[] = [raw.trim()]
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) attempts.push(fenced[1].trim())
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first >= 0 && last > first) attempts.push(raw.slice(first, last + 1))
  for (const text of attempts) {
    if (!text) continue
    const parsed = tryParse(text)
    if (parsed.ok) return parsed.value
  }
  throw new ValidationError('模型返回的内容不是合法的 JSON')
}

const squash = (text: string): string => text.replace(/[\s　]+/g, '')

/** True when the quote appears in the resume, comparing with all whitespace removed on both sides. */
export function verifyQuote(quote: string, resumeText: string): boolean {
  const q = squash(quote)
  return q.length > 0 && squash(resumeText).includes(q)
}

function parseEvidence(value: unknown, resumeText: string): Evidence[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, MAX_EVIDENCE)
    .map((quote) => ({ quote, verified: verifyQuote(quote, resumeText) }))
}

function parseDimension(key: DimensionKey, value: unknown, resumeText: string): DimensionScore {
  if (!isRecord(value)) throw new ValidationError(`维度 ${key} 的内容不是对象`)
  const reason = typeof value.reason === 'string' ? value.reason : ''
  const raw = value.score
  const notMentioned = value.status === 'not_mentioned' || raw === null
  if (notMentioned) {
    return { score: null, status: 'not_mentioned', reason, evidence: parseEvidence(value.evidence, resumeText) }
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 10) {
    throw new ValidationError(`维度 ${key} 的分数必须是 0 到 10 的整数，收到 ${JSON.stringify(raw)}`)
  }
  return { score: raw, status: 'ok', reason, evidence: parseEvidence(value.evidence, resumeText) }
}

/** Validate and normalise the model's JSON for exactly the requested dimensions. */
export function parseScoringResult(raw: string, requested: DimensionKey[], resumeText: string): ScoringResult {
  const data = extractJson(raw)
  if (!isRecord(data)) throw new ValidationError('模型返回的 JSON 不是对象')
  if (!isRecord(data.scores)) throw new ValidationError('模型返回的 JSON 缺少 scores 对象')
  const known = new Set<string>(DIMENSIONS.map((d) => d.key))
  const scores: ScoringResult['scores'] = {}
  for (const key of requested) {
    if (!known.has(key)) throw new ValidationError(`未知维度 ${key}`)
    if (!(key in data.scores)) throw new ValidationError(`缺少维度 ${key}`)
    scores[key] = parseDimension(key, data.scores[key], resumeText)
  }
  const name = typeof data.name === 'string' ? data.name.trim() : ''
  const summary = typeof data.summary === 'string' ? [...data.summary].slice(0, MAX_SUMMARY_CHARS).join('') : ''
  return { name, summary, scores }
}
