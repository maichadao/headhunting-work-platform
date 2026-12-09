import { abortError, abortableSleep } from '../../core/abort'
import type { LLMClient } from '../types'

const DEFAULT_DELAY_MS = 600
const MAX_QUOTE_CHARS = 40
const MAX_SUMMARY_CHARS = 60

// Deterministic stand-in for a real model, for local development and demos: it scores by how
// many JD keywords appear in the resume. It does not understand the text.

function hash(text: string): number {
  let h = 7
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) % 100003
  return h
}

function between(text: string, tag: 'jd' | 'resume'): string | null {
  const start = text.indexOf(`<${tag}>`)
  const end = text.indexOf(`</${tag}>`)
  if (start < 0 || end < start) return null
  return text.slice(start + tag.length + 2, end).trim()
}

function keywords(jd: string): string[] {
  const words = jd.split(/[^一-龥A-Za-z0-9]+/).filter((w) => [...w].length >= 2)
  return [...new Set(words)]
}

function guessName(resume: string): string {
  const first = resume.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? ''
  return /^[一-龥·]{2,5}$/.test(first) || /^[A-Za-z][A-Za-z .'-]{1,30}$/.test(first) ? first : ''
}

const clamp = (n: number) => Math.min(10, Math.max(0, n))
const clip = (text: string, chars: number) => [...text].slice(0, chars).join('')

function reply(user: string): string {
  const jd = between(user, 'jd')
  const resume = between(user, 'resume')
  if (jd === null || resume === null) throw new Error('mock LLM: unrecognised prompt (no <jd>/<resume> block)')

  // Only the part before the JD is the dimension list; later lines come from untrusted text.
  const dimensions = [...user.slice(0, user.indexOf('<jd>')).matchAll(/^- (\w+)｜/gm)].map((m) => m[1])

  const lower = resume.toLowerCase()
  const words = keywords(jd)
  const hits = words.filter((w) => lower.includes(w.toLowerCase()))
  const base = words.length ? (hits.length / words.length) * 10 : 0
  const lines = resume
    .split('\n')
    .map((l) => l.trim().replace(/^[-•·*]\s*/, ''))
    .filter((l) => l.length > 0 && hits.some((w) => l.toLowerCase().includes(w.toLowerCase())))

  const scores: Record<string, unknown> = {}
  for (const key of dimensions) {
    if (hits.length === 0) {
      scores[key] = { score: null, status: 'not_mentioned', reason: '简历没有提供与 JD 相关的信息', evidence: [] }
      continue
    }
    const offset = (hash(key) % 5) - 2
    scores[key] = {
      score: clamp(Math.round(base + offset)),
      status: 'ok',
      reason: `模拟评分：简历提到了 JD 关键词 ${hits.slice(0, 3).join('、')}`,
      evidence: [clip(lines[hash(key) % lines.length], MAX_QUOTE_CHARS)],
    }
  }

  const summary =
    hits.length === 0
      ? '模拟评分：简历与 JD 没有共同关键词。'
      : `模拟评分：简历命中 JD 关键词 ${hits.length}/${words.length}。`
  return JSON.stringify({ name: guessName(resume), summary: clip(summary, MAX_SUMMARY_CHARS), scores })
}

export function createMockLlm(opts: { delayMs?: number } = {}): LLMClient {
  const delayMs = opts.delayMs ?? DEFAULT_DELAY_MS
  return {
    async complete(_system, user, callOpts) {
      if (callOpts?.signal?.aborted) throw abortError()
      const text = reply(user)
      await abortableSleep(delayMs, callOpts?.signal)
      return text
    },
  }
}
