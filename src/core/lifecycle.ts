import { dimensionsToScore } from './scoring'
import type { Candidate, DimensionSetting, Job } from './types'

// A JD edit that only moves whitespace must not invalidate every score.
function normalizeJd(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t　]+$/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

/** Save new JD text. jdVersion goes up by one only when the wording changed, not just whitespace. */
export function updateJd(job: Job, jd: string, now: number = Date.now()): Job {
  if (jd === job.jd) return job
  const changed = normalizeJd(jd) !== normalizeJd(job.jd)
  return { ...job, jd, jdVersion: changed ? job.jdVersion + 1 : job.jdVersion, updatedAt: now }
}

/** Save new dimension choices and weights. Never touches jdVersion: scores stay valid. */
export function updateDimensions(job: Job, dimensions: DimensionSetting[], now: number = Date.now()): Job {
  return { ...job, dimensions, updatedAt: now }
}

/**
 * Is there model work to do for this candidate, whoever may hold the lease? True while it is in
 * `scoring`, or when it is `done` but scored against an older JD or missing an enabled dimension.
 */
export function hasScoringWork(c: Candidate, job: Job): boolean {
  if (c.status === 'scoring') return true
  if (c.status !== 'done') return false
  return c.scoredJdVersion !== job.jdVersion || dimensionsToScore(c, job).length > 0
}

/** hasScoringWork, and nobody else holds a live lease. A lease exactly `leaseMs` old is still live. */
export function needsScoring(c: Candidate, job: Job, now: number, leaseMs: number): boolean {
  if (!hasScoringWork(c, job)) return false
  if (c.status !== 'scoring') return true
  return c.scoringStartedAt === undefined || c.scoringStartedAt < now - leaseMs
}
