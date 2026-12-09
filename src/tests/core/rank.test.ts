import { computeTotal, displayStatus, normalizeWeights, rankCandidates, weightPercents } from '../../core/rank'
import type { Candidate, DimensionKey, DimensionSetting, Job, Level } from '../../core/types'

const s = (pairs: [DimensionKey, Level][]): DimensionSetting[] =>
  pairs.map(([key, level]) => ({ key, enabled: true, level }))

const cand = (scores: Partial<Record<DimensionKey, number | null>>, extra: Partial<Candidate> = {}): Candidate => {
  const built: Candidate['scores'] = {}
  for (const [key, value] of Object.entries(scores) as [DimensionKey, number | null][]) {
    built[key] =
      value === null
        ? { score: null, status: 'not_mentioned', reason: '', evidence: [] }
        : { score: value, status: 'ok', reason: '', evidence: [] }
  }
  return {
    id: 'c',
    jobId: 'j',
    name: 'n',
    fileName: 'n.pdf',
    resumePath: 'p',
    resumeText: 't',
    status: 'done',
    scoredJdVersion: 1,
    scores: built,
    summary: '',
    createdAt: 1,
    ...extra,
  }
}

const job = (dimensions: DimensionSetting[], jdVersion = 1): Job => ({
  id: 'j',
  title: 't',
  jd: 'jd',
  jdVersion,
  dimensions,
  createdAt: 0,
  updatedAt: 0,
})

describe('normalizeWeights', () => {
  test('normalizes levels to weights', () => {
    expect(normalizeWeights(s([['education', 3], ['skills', 3]]))).toEqual({ education: 0.5, skills: 0.5 })
  })

  test('ignores disabled dimensions', () => {
    const settings: DimensionSetting[] = [
      { key: 'education', enabled: true, level: 3 },
      { key: 'skills', enabled: false, level: 5 },
    ]
    expect(normalizeWeights(settings)).toEqual({ education: 1 })
  })

  test('returns an empty object when nothing is enabled', () => {
    expect(normalizeWeights([{ key: 'education', enabled: false, level: 3 }])).toEqual({})
  })
})

describe('weightPercents', () => {
  test('sums to 100 using the largest remainder method', () => {
    const p = weightPercents(s([['education', 3], ['skills', 5]]))
    expect(p.education! + p.skills!).toBe(100)
  })

  // 余数相同时，按 DIMENSIONS 顺序靠后的维度先得（顺序：education, domain_fit, experience, skills, ...）
  test('on equal remainders the later dimension in DIMENSIONS order gets the extra point', () => {
    expect(weightPercents(s([['education', 3], ['experience', 3], ['skills', 3]]))).toEqual({
      education: 33,
      experience: 33,
      skills: 34,
    })
  })

  test('five dimensions with one at level 5 gives 17/18/18/29/18', () => {
    const p = weightPercents(
      s([
        ['education', 3],
        ['domain_fit', 3],
        ['experience', 3],
        ['skills', 5],
        ['achievements', 3],
      ]),
    )
    expect(p).toEqual({ education: 17, domain_fit: 18, experience: 18, skills: 29, achievements: 18 })
    expect(Object.values(p).reduce((a, b) => a + b, 0)).toBe(100)
  })

  test('returns an empty object when nothing is enabled', () => {
    expect(weightPercents([])).toEqual({})
  })
})

describe('computeTotal', () => {
  test('total = sum(score * weight) * 10 rounded to 1 decimal', () => {
    expect(computeTotal(cand({ education: 7, skills: 9 }), s([['education', 3], ['skills', 3]])).total).toBe(80)
    expect(computeTotal(cand({ education: 7, skills: 8 }), s([['education', 1], ['skills', 2]])).total).toBe(76.7)
  })

  test('not_mentioned counts as 0 but the candidate is still complete', () => {
    const r = computeTotal(cand({ education: 7, skills: null }), s([['education', 3], ['skills', 3]]))
    expect(r).toEqual({ total: 35, complete: true, missing: [] })
  })

  test('an enabled dimension without a score makes the candidate incomplete', () => {
    const r = computeTotal(cand({ education: 7 }), s([['education', 3], ['skills', 3]]))
    expect(r.complete).toBe(false)
    expect(r.missing).toEqual(['skills'])
    expect(r.total).toBe(35)
  })

  test('scores on disabled dimensions are ignored', () => {
    const settings: DimensionSetting[] = [
      { key: 'education', enabled: true, level: 3 },
      { key: 'skills', enabled: false, level: 3 },
    ]
    expect(computeTotal(cand({ education: 6, skills: 10 }), settings)).toEqual({ total: 60, complete: true, missing: [] })
  })

  test('no enabled dimension gives total 0 and complete', () => {
    const settings: DimensionSetting[] = [{ key: 'education', enabled: false, level: 3 }]
    expect(computeTotal(cand({ education: 9 }), settings)).toEqual({ total: 0, complete: true, missing: [] })
  })
})

describe('displayStatus', () => {
  test('done with the current jdVersion stays done', () => {
    expect(displayStatus(cand({}), job([]))).toBe('done')
  })

  test('done scored against an older jdVersion shows as stale', () => {
    expect(displayStatus(cand({}, { scoredJdVersion: 1 }), job([], 2))).toBe('stale')
  })

  test('other statuses are never turned into stale', () => {
    for (const status of ['parsing', 'scoring', 'failed'] as const) {
      expect(displayStatus(cand({}, { status, scoredJdVersion: 0 }), job([], 2))).toBe(status)
    }
  })
})

describe('rankCandidates', () => {
  test('ranking: complete desc, then incomplete and stale by total, then in-progress, then failed', () => {
    const dims = s([['education', 5], ['skills', 1]])
    const A = cand({ education: 7, skills: 7 }, { id: 'A' }) // 70, complete
    const B = cand({ education: 10 }, { id: 'B' }) // 83.3, skills missing → incomplete
    const C = cand({ education: 9, skills: 5 }, { id: 'C' }) // 83.3, complete
    const D = cand({}, { id: 'D', status: 'scoring' })
    const E = cand({}, { id: 'E', status: 'failed' })
    const F = cand({ education: 6, skills: 6 }, { id: 'F', scoredJdVersion: 0 }) // 60, stale
    const ranked = rankCandidates([A, B, C, D, E, F], job(dims))
    expect(ranked.map((r) => r.candidate.id)).toEqual(['C', 'A', 'B', 'F', 'D', 'E'])
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, null, null, null, null])
    expect(ranked.map((r) => r.status)).toEqual(['done', 'done', 'done', 'stale', 'scoring', 'failed'])
  })

  test('an incomplete candidate with a higher total still ranks below a complete one', () => {
    const dims = s([['education', 5], ['skills', 1]])
    const complete = cand({ education: 5, skills: 5 }, { id: 'complete' }) // 50
    const incomplete = cand({ education: 10 }, { id: 'incomplete' }) // 83.3
    const ranked = rankCandidates([incomplete, complete], job(dims))
    expect(ranked.map((r) => r.candidate.id)).toEqual(['complete', 'incomplete'])
  })

  test('ties are broken by createdAt ascending', () => {
    const dims = s([['education', 3]])
    const late = cand({ education: 8 }, { id: 'late', createdAt: 5 })
    const early = cand({ education: 8 }, { id: 'early', createdAt: 2 })
    const ranked = rankCandidates([late, early], job(dims))
    expect(ranked.map((r) => r.candidate.id)).toEqual(['early', 'late'])
    expect(ranked.map((r) => r.rank)).toEqual([1, 2])
  })

  test('in-progress candidates are ordered by createdAt, not by partial total', () => {
    const dims = s([['education', 3]])
    const second = cand({ education: 9 }, { id: 'second', status: 'scoring', createdAt: 7 })
    const first = cand({}, { id: 'first', status: 'parsing', createdAt: 3 })
    const ranked = rankCandidates([second, first], job(dims))
    expect(ranked.map((r) => r.candidate.id)).toEqual(['first', 'second'])
  })

  test('returns total, complete and missing for every candidate', () => {
    const dims = s([['education', 3], ['skills', 3]])
    const [r] = rankCandidates([cand({ education: 7 }, { id: 'x' })], job(dims))
    expect(r).toMatchObject({ total: 35, complete: false, missing: ['skills'], rank: null })
  })

  test('empty list gives an empty ranking', () => {
    expect(rankCandidates([], job([]))).toEqual([])
  })
})

describe('rankCandidates with nothing to compare', () => {
  test('no dimension enabled: nobody gets a rank (the page says the total cannot be computed)', () => {
    const none: DimensionSetting[] = [{ key: 'education', enabled: false, level: 3 }]
    const ranked = rankCandidates([cand({ education: 9 }, { id: 'a' }), cand({ education: 2 }, { id: 'b' })], job(none))
    expect(ranked.map((r) => r.rank)).toEqual([null, null])
  })

  test('a stored level of 0 (not reachable from the page, but the database accepts it) gives no NaN and no rank', () => {
    const zero = [{ key: 'education', enabled: true, level: 0 as unknown as Level }] as DimensionSetting[]
    const [r] = rankCandidates([cand({ education: 9 })], job(zero))
    expect(Number.isNaN(r.total)).toBe(false)
    expect(r.rank).toBeNull()
  })
})
