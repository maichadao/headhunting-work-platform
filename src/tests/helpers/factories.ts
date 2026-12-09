import { DIMENSIONS, defaultDimensionSettings } from '../../core/dimensions'
import type { Candidate, DimensionKey, DimensionScore, DimensionSetting, Job, Level } from '../../core/types'

let seq = 0

export function makeJob(over: Partial<Job> = {}): Job {
  seq++
  return {
    id: `job-${seq}`,
    title: `岗位 ${seq}`,
    jd: 'Excel 财务分析 预算',
    jdVersion: 1,
    dimensions: defaultDimensionSettings(),
    createdAt: 1000 + seq,
    updatedAt: 1000 + seq,
    ...over,
  }
}

export function makeCandidate(over: Partial<Candidate> = {}): Candidate {
  seq++
  return {
    id: `cand-${seq}`,
    jobId: 'job-x',
    name: `候选人${seq}`,
    fileName: `resume-${seq}.pdf`,
    resumePath: `u/resumes/job-x/cand-${seq}-resume-${seq}.pdf`,
    resumeText: '负责月度经营分析',
    status: 'scoring',
    scoredJdVersion: 1,
    scores: {},
    summary: '',
    createdAt: 2000 + seq,
    ...over,
  }
}

/** All 8 dimension settings, with only `keys` enabled. Always in DIMENSIONS order. */
export function dimsEnabled(keys: DimensionKey[], level: Level = 3): DimensionSetting[] {
  return DIMENSIONS.map((d) => ({ key: d.key, enabled: keys.includes(d.key), level }))
}

export function okScore(score: number, reason = '理由'): DimensionScore {
  return { score, status: 'ok', reason, evidence: [] }
}
