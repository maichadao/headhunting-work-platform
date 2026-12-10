import type { Backend } from '../adapters/types'
import { newId } from './id'
import type { Candidate, Job, Resume } from './types'

/**
 * Library resumes this job has no working row for: the people who were uploaded for another job
 * and could be scored here without uploading anything again. A failed row counts as missing, so
 * it can be tried again from here.
 */
export function missingFromJob(resumes: Resume[], rows: Candidate[]): Resume[] {
  const scored = new Set(rows.filter((c) => c.status !== 'failed').map((c) => c.resumeId ?? c.id))
  return resumes.filter((r) => !scored.has(r.id) && r.resumeText !== '')
}

/**
 * Give `job` a scoring row for every resume it does not have yet. Nothing is uploaded and no
 * model call happens here: the rows arrive as `scoring` and the queue picks them up, so the
 * caller decides when credits are spent.
 */
export async function addLibraryToJob(
  job: Job,
  resumes: Resume[],
  backend: Backend,
  now: () => number = Date.now,
): Promise<Candidate[]> {
  const rows = await backend.storage.listCandidates(job.id)
  const missing = missingFromJob(resumes, rows)
  const created: Candidate[] = []
  for (const resume of missing) {
    const candidate: Candidate = {
      id: newId(),
      jobId: job.id,
      resumeId: resume.id,
      name: resume.name,
      fileName: resume.fileName,
      resumePath: resume.resumePath,
      resumeText: resume.resumeText,
      status: 'scoring',
      scoredJdVersion: job.jdVersion,
      scores: {},
      summary: '',
      createdAt: now(),
    }
    await backend.storage.saveCandidate(candidate)
    created.push(candidate)
  }
  return created
}
