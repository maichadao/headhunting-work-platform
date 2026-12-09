import { DIMENSIONS } from './dimensions'
import type { Candidate, DimensionKey, DimensionSetting, DisplayStatus, Job } from './types'

type Weights = Partial<Record<DimensionKey, number>>

export interface RankedCandidate {
  candidate: Candidate
  total: number
  complete: boolean
  missing: DimensionKey[]
  status: DisplayStatus
  /** Only complete, finished candidates get a rank; everyone else is null (shown as "—"). */
  rank: number | null
}

function enabledSettings(settings: DimensionSetting[]): DimensionSetting[] {
  return settings.filter((s) => s.enabled)
}

/** w_i = level_i / sum(level) over enabled dimensions. */
export function normalizeWeights(settings: DimensionSetting[]): Weights {
  const on = enabledSettings(settings)
  const sum = on.reduce((acc, s) => acc + s.level, 0)
  const weights: Weights = {}
  // A total level of 0 (the page offers 1-5, but a stored row can say 0) would divide by zero.
  if (sum <= 0) return weights
  for (const s of on) weights[s.key] = s.level / sum
  return weights
}

/** Whole-number percentages that add up to 100 (largest remainder; later dimension wins ties). */
export function weightPercents(settings: DimensionSetting[]): Weights {
  const weights = normalizeWeights(settings)
  const order = new Map(DIMENSIONS.map((d, i) => [d.key, i]))
  const items = (Object.keys(weights) as DimensionKey[]).map((key) => {
    const raw = weights[key]! * 100
    return { key, floor: Math.floor(raw), remainder: raw - Math.floor(raw), order: order.get(key)! }
  })
  const extra = 100 - items.reduce((acc, i) => acc + i.floor, 0)
  const byRemainder = [...items].sort((a, b) => b.remainder - a.remainder || b.order - a.order)
  for (const item of byRemainder.slice(0, items.length ? extra : 0)) item.floor += 1
  const result: Weights = {}
  for (const item of items) result[item.key] = item.floor
  return result
}

/** total = sum(score * weight) * 10, one decimal. A null score counts as 0; a missing score marks the candidate incomplete. */
export function computeTotal(
  c: Candidate,
  settings: DimensionSetting[],
): { total: number; complete: boolean; missing: DimensionKey[] } {
  const weights = normalizeWeights(settings)
  const missing: DimensionKey[] = []
  let total = 0
  for (const key of Object.keys(weights) as DimensionKey[]) {
    const entry = c.scores[key]
    if (!entry) {
      missing.push(key)
      continue
    }
    total += (entry.score ?? 0) * weights[key]!
  }
  return { total: Math.round(total * 100) / 10, complete: missing.length === 0, missing }
}

/** `stale` is derived, never stored: finished work scored against an older JD version. */
export function displayStatus(c: Candidate, job: Job): DisplayStatus {
  return c.status === 'done' && c.scoredJdVersion !== job.jdVersion ? 'stale' : c.status
}

// Lower group sorts first: 0 complete, 1 incomplete or stale, 2 in progress, 3 failed.
function groupOf(r: RankedCandidate): number {
  if (r.status === 'done' && r.complete) return 0
  if (r.status === 'done' || r.status === 'stale') return 1
  if (r.status === 'parsing' || r.status === 'scoring') return 2
  return 3
}

export function rankCandidates(candidates: Candidate[], job: Job): RankedCandidate[] {
  // With no weighted dimension there is nothing to compare: the page says the total cannot be
  // computed, so nobody may be handed a rank either.
  const comparable = Object.keys(normalizeWeights(job.dimensions)).length > 0
  const rows: RankedCandidate[] = candidates.map((candidate) => ({
    candidate,
    ...computeTotal(candidate, job.dimensions),
    status: displayStatus(candidate, job),
    rank: null,
  }))
  rows.sort((a, b) => {
    const ga = groupOf(a)
    const gb = groupOf(b)
    if (ga !== gb) return ga - gb
    if (ga <= 1 && a.total !== b.total) return b.total - a.total
    return a.candidate.createdAt - b.candidate.createdAt
  })
  let next = 1
  if (comparable) for (const row of rows) if (groupOf(row) === 0) row.rank = next++
  return rows
}
