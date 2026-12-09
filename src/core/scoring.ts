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

/** The lease this candidate was scored under belongs to someone else now, or the candidate was deleted. */
export class LeaseLostError extends Error {
  constructor() {
    super('the scoring lease was lost')
    this.name = 'LeaseLostError'
  }
}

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
 * `failed`, never stuck in `scoring`. A model failure is saved as `failed`. Three things throw
 * and write nothing more: an abort, a storage error while saving (not the model's fault, so the
 * candidate must not be marked failed for it), and LeaseLostError.
 *
 * A candidate that carries a lease (the queue passes one it has claimed) is saved with
 * saveIfLeased, so a scorer that was too slow can neither overwrite the colleague who took the
 * lease over nor bring back a candidate that was deleted meanwhile. Without a lease it is a plain save.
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
    if (c.scoringBy !== undefined && c.scoringStartedAt !== undefined) {
      if (!(await backend.storage.saveIfLeased(next, c.scoringBy, c.scoringStartedAt))) throw new LeaseLostError()
    } else {
      await backend.storage.saveCandidate(next)
    }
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
  let finished: Candidate
  try {
    const parsed = await withRetry(
      async () => parseScoringResult(await backend.llm.complete(system, user, { signal }), dimensions, c.resumeText),
      { retries: VALIDATION_RETRIES, signal },
    )
    // A reply that arrives after the abort belongs to work the caller no longer wants.
    if (signal?.aborted) throw abortError()
    const { error: _error, ...rest } = clearLease(c)
    finished = {
      ...rest,
      name: parsed.name || c.name,
      summary: parsed.summary || c.summary,
      scores: { ...keptScores, ...parsed.scores },
      scoredJdVersion: job.jdVersion,
      status: 'done',
    }
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw isAbortError(error) ? error : abortError()
    finished = { ...clearLease(c), status: 'failed', error: failureText(error) }
  }
  // Saving is outside the try on purpose: a storage error here says nothing about the model.
  return save(finished)
}
