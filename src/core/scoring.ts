import type { Backend } from '../adapters/types'
import { RateLimitError } from '../adapters/types'
import { abortError, isAbortError } from './abort'
import { DIMENSIONS } from './dimensions'
import { PARSE_ERROR_TEXT } from './parse'
import { buildScoringMessages } from './prompt'
import { withRetry } from './retry'
import type { Candidate, DimensionKey, Job } from './types'
import { ValidationError, parseScoringResult } from './validate'

const VALIDATION_RETRIES = 2

/** The same candidate with the scoring lease removed. */
export function clearLease(c: Candidate): Candidate {
  const { scoringBy: _by, scoringStartedAt: _at, ...rest } = c
  return rest
}

/**
 * Which dimensions the model still has to score: every enabled one if the JD changed since this
 * candidate was scored, otherwise only the enabled ones that have no score yet. Dimension order.
 */
export function dimensionsToScore(c: Candidate, job: Job): DimensionKey[] {
  const enabled = new Set(job.dimensions.filter((d) => d.enabled).map((d) => d.key))
  const ordered = DIMENSIONS.map((d) => d.key).filter((key) => enabled.has(key))
  return c.scoredJdVersion !== job.jdVersion ? ordered : ordered.filter((key) => !c.scores[key])
}

function failureText(error: unknown): string {
  if (error instanceof RateLimitError) return '评分失败：调用大模型过于频繁，请稍后重试。'
  if (error instanceof ValidationError) return `评分失败：大模型多次返回了不符合要求的内容（${error.message}）`
  const message = error instanceof Error ? error.message.trim() : ''
  return `评分失败：${message || '未知错误'}`
}

/**
 * Score one candidate against the job and save the result. The candidate ends as `done` or
 * `failed`, never stuck in `scoring`. Only an abort throws, and then nothing is written.
 */
export async function scoreCandidate(
  c: Candidate,
  job: Job,
  backend: Backend,
  opts: { signal?: AbortSignal } = {},
): Promise<Candidate> {
  const { signal } = opts
  if (signal?.aborted) throw abortError()

  const dimensions = dimensionsToScore(c, job)
  const jdChanged = c.scoredJdVersion !== job.jdVersion
  const keptScores = jdChanged ? {} : c.scores
  const save = async (next: Candidate): Promise<Candidate> => {
    await backend.storage.saveCandidate(next)
    return next
  }

  if (dimensions.length === 0) {
    const { error: _error, ...rest } = clearLease(c)
    return save({ ...rest, status: 'done', scores: keptScores, scoredJdVersion: job.jdVersion })
  }

  if (c.resumeText.trim() === '') {
    return save({ ...clearLease(c), status: 'failed', error: c.error || PARSE_ERROR_TEXT.no_text })
  }

  const { system, user } = buildScoringMessages({ jd: job.jd, resumeText: c.resumeText, dimensions })
  try {
    const parsed = await withRetry(
      async () => parseScoringResult(await backend.llm.complete(system, user, { signal }), dimensions, c.resumeText),
      { retries: VALIDATION_RETRIES, signal },
    )
    // A reply that arrives after the abort belongs to work the caller no longer wants.
    if (signal?.aborted) throw abortError()
    const { error: _error, ...rest } = clearLease(c)
    return await save({
      ...rest,
      name: parsed.name || c.name,
      summary: parsed.summary || c.summary,
      scores: { ...keptScores, ...parsed.scores },
      scoredJdVersion: job.jdVersion,
      status: 'done',
    })
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw isAbortError(error) ? error : abortError()
    return save({ ...clearLease(c), status: 'failed', error: failureText(error) })
  }
}
