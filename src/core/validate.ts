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

/**
 * Every top-level `{ ... }` block of `text`, in order. Braces inside a string value, and escaped
 * quotes inside it, do not count, so a sentence around the JSON that mentions braces cannot
 * shift the cut.
 */
function objectBlocks(text: string): string[] {
  const blocks: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"' && depth > 0) inString = true
    else if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0) blocks.push(text.slice(start, i + 1))
    }
  }
  return blocks
}

/**
 * Parse the model's reply: plain JSON, a ```json fence, or a `{ ... }` block inside other text.
 * When there are several blocks the first one that parses and has a `scores` object wins, else
 * the first one that parses.
 */
export function extractJson(raw: string): unknown {
  const attempts: string[] = [raw.trim()]
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) attempts.push(fenced[1].trim())
  for (const text of attempts) {
    if (!text) continue
    const parsed = tryParse(text)
    if (parsed.ok) return parsed.value
  }
  let firstParsed: { value: unknown } | undefined
  for (const block of objectBlocks(raw)) {
    const parsed = tryParse(block)
    if (!parsed.ok) continue
    if (isRecord(parsed.value) && isRecord(parsed.value.scores) && Object.keys(parsed.value.scores).length > 0) return parsed.value
    firstParsed ??= { value: parsed.value }
  }
  if (firstParsed) return firstParsed.value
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
  const reason = typeof value.reason === 'string' ? value.reason.trim() : ''
  const raw = value.score
  const notMentioned = value.status === 'not_mentioned' || raw === null
  if (notMentioned) {
    return { score: null, status: 'not_mentioned', reason, evidence: parseEvidence(value.evidence, resumeText) }
  }
  // Only 'ok' (or no status at all) may carry a score. Any other word is a reply that does not
  // follow the format, so it is retried instead of being believed.
  if (value.status !== undefined && value.status !== 'ok') {
    throw new ValidationError(`维度 ${key} 的 status 必须是 ok 或 not_mentioned，收到 ${JSON.stringify(value.status)}`)
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 10) {
    throw new ValidationError(`维度 ${key} 的分数必须是 0 到 10 的整数，收到 ${JSON.stringify(raw)}`)
  }
  // Every score has to point at the resume: a reason and at least one quote. (Whether a quote
  // really is in the resume is a separate check and only marks it, see verifyQuote.)
  if (reason === '') throw new ValidationError(`维度 ${key} 有分数但没有理由`)
  const evidence = parseEvidence(value.evidence, resumeText)
  if (evidence.length === 0) throw new ValidationError(`维度 ${key} 有分数但没有原文引用`)
  return { score: raw, status: 'ok', reason, evidence }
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
