import { candidateToRow, jobToRow, rowToCandidate, rowToJob, type CandidateRow } from '../../adapters/workbuddy/mapping'
import { dimsEnabled, makeCandidate, makeJob, okScore } from '../helpers/factories'

describe('job mapping', () => {
  test('a job survives the round trip', () => {
    const job = makeJob({ jd: '要求 Excel', jdVersion: 4, dimensions: dimsEnabled(['skills', 'education'], 5), createdAt: 11, updatedAt: 22 })
    expect(rowToJob(jobToRow(job))).toEqual(job)
  })

  test('columns are snake_case and carry the right values', () => {
    const row = jobToRow(makeJob({ jdVersion: 3, createdAt: 5, updatedAt: 6 }))
    expect(row).toMatchObject({ jd_version: 3, created_at: 5, updated_at: 6 })
    expect(Object.keys(row).every((k) => k === k.toLowerCase())).toBe(true)
  })
})

describe('candidate mapping', () => {
  const full = () =>
    makeCandidate({
      status: 'scoring',
      scoringBy: 'alice',
      scoringStartedAt: 99,
      error: '评分失败：x',
      scores: { education: { ...okScore(8), evidence: [{ quote: '复旦大学', verified: true }] }, skills: { score: null, status: 'not_mentioned', reason: '', evidence: [] } },
      summary: '总结',
    })

  test('a candidate with every field survives the round trip', () => {
    const c = full()
    expect(rowToCandidate(candidateToRow(c))).toEqual(c)
  })

  test('a candidate without lease or error comes back without those keys at all', () => {
    const c = makeCandidate({ status: 'done' })
    const back = rowToCandidate(candidateToRow(c))
    expect(back).toEqual(c)
    expect('scoringBy' in back).toBe(false)
    expect('scoringStartedAt' in back).toBe(false)
    expect('error' in back).toBe(false)
  })

  test('a missing lease is written as null, so saving a candidate clears the lease in the row', () => {
    const row = candidateToRow(makeCandidate({ status: 'done' }))
    expect(row.scoring_by).toBeNull()
    expect(row.scoring_started_at).toBeNull()
    expect(row.error).toBeNull()
  })

  test('every column name is snake_case with no capital letters', () => {
    for (const key of Object.keys(candidateToRow(full()))) expect(key).toMatch(/^[a-z]+(_[a-z]+)*$/)
  })

  test('the row carries the lease under the names the claim statement filters on', () => {
    const row = candidateToRow(full())
    expect(row).toMatchObject({ scoring_by: 'alice', scoring_started_at: 99, scored_jd_version: 1, job_id: expect.any(String) })
  })

  test('the row has exactly the columns schema.sql declares', () => {
    const columns: Array<keyof CandidateRow> = [
      'id', 'job_id', 'resume_id', 'name', 'file_name', 'resume_path', 'resume_text', 'status',
      'scored_jd_version', 'scoring_by', 'scoring_started_at', 'scores', 'summary', 'error', 'created_at',
    ]
    expect(Object.keys(candidateToRow(full())).sort()).toEqual([...columns].sort())
  })
})
