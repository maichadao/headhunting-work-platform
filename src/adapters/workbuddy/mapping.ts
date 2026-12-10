import type { Candidate, DimensionScore, DimensionSetting, Job, Resume, StoredStatus } from '../../core/types'
import type { DimensionKey } from '../../core/types'
import type { JoinRequest } from '../types'

// Database rows use snake_case. This file is the only place the two spellings meet.

export interface JobRow {
  id: string
  title: string
  jd: string
  jd_version: number
  dimensions: DimensionSetting[]
  created_at: number
  updated_at: number
}

export interface CandidateRow {
  id: string
  job_id: string
  resume_id: string | null
  name: string
  file_name: string
  resume_path: string
  resume_text: string
  status: StoredStatus
  scored_jd_version: number
  scoring_by: string | null
  scoring_started_at: number | null
  scores: Partial<Record<DimensionKey, DimensionScore>>
  summary: string
  error: string | null
  created_at: number
}

export function jobToRow(job: Job): JobRow {
  return {
    id: job.id,
    title: job.title,
    jd: job.jd,
    jd_version: job.jdVersion,
    dimensions: job.dimensions,
    created_at: job.createdAt,
    updated_at: job.updatedAt,
  }
}

export function rowToJob(row: JobRow): Job {
  return {
    id: row.id,
    title: row.title,
    jd: row.jd,
    jdVersion: row.jd_version,
    dimensions: row.dimensions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** The lease columns. Names and filter syntax for them are built here and nowhere else. */
export const LEASE_COLUMNS = { by: 'scoring_by', at: 'scoring_started_at' } as const

export function leaseToRow(by: string, at: number): { scoring_by: string; scoring_started_at: number } {
  return { scoring_by: by, scoring_started_at: at }
}

/** PostgREST `or` filter that matches a candidate with no lease, or one that started before `staleBefore`. */
export function leaseFreeFilter(staleBefore: number): string {
  return `${LEASE_COLUMNS.at}.is.null,${LEASE_COLUMNS.at}.lt.${staleBefore}`
}

/** A missing lease or error is written as null, so saving a candidate also clears them in the row. */
export function candidateToRow(c: Candidate): CandidateRow {
  return {
    id: c.id,
    job_id: c.jobId,
    resume_id: c.resumeId ?? null,
    name: c.name,
    file_name: c.fileName,
    resume_path: c.resumePath,
    resume_text: c.resumeText,
    status: c.status,
    scored_jd_version: c.scoredJdVersion,
    scoring_by: c.scoringBy ?? null,
    scoring_started_at: c.scoringStartedAt ?? null,
    scores: c.scores,
    summary: c.summary,
    error: c.error ?? null,
    created_at: c.createdAt,
  }
}

export function rowToCandidate(row: CandidateRow): Candidate {
  const candidate: Candidate = {
    id: row.id,
    jobId: row.job_id,
    name: row.name,
    fileName: row.file_name,
    resumePath: row.resume_path,
    resumeText: row.resume_text,
    status: row.status,
    scoredJdVersion: row.scored_jd_version,
    scores: row.scores,
    summary: row.summary,
    createdAt: row.created_at,
  }
  if (row.scoring_by !== null) candidate.scoringBy = row.scoring_by
  if (row.scoring_started_at !== null) candidate.scoringStartedAt = row.scoring_started_at
  if (row.error !== null) candidate.error = row.error
  if (row.resume_id !== null) candidate.resumeId = row.resume_id
  return candidate
}

export interface ResumeRow {
  id: string
  name: string
  file_name: string
  file_key: string
  resume_path: string
  resume_text: string
  created_at: number
  created_by: string
}

export function resumeToRow(r: Resume): ResumeRow {
  return {
    id: r.id,
    name: r.name,
    file_name: r.fileName,
    file_key: r.fileKey,
    resume_path: r.resumePath,
    resume_text: r.resumeText,
    created_at: r.createdAt,
    created_by: r.createdBy,
  }
}

export function rowToResume(row: ResumeRow): Resume {
  return {
    id: row.id,
    name: row.name,
    fileName: row.file_name,
    fileKey: row.file_key,
    resumePath: row.resume_path,
    resumeText: row.resume_text,
    createdAt: row.created_at,
    createdBy: row.created_by,
  }
}

/** Columns of join_requests, spelled once. `requested_at`/`decided_at` are timestamptz. */
export const JOIN_COLUMNS = 'user_id, display_name, status, requested_at, decided_at'

export interface JoinRow {
  user_id: string
  display_name: string
  status: string
  requested_at: string
  decided_at: string | null
}

function joinStatus(value: string): JoinRequest['status'] {
  return value === 'approved' || value === 'rejected' ? value : 'pending'
}

/** Timestamps arrive as ISO strings; the app keeps ms since epoch like everywhere else. */
function ms(value: string | null): number {
  if (value === null) return 0
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function rowToJoinRequest(row: JoinRow): JoinRequest {
  return {
    userId: row.user_id,
    displayName: row.display_name,
    status: joinStatus(row.status),
    requestedAt: ms(row.requested_at),
    decidedAt: row.decided_at === null ? null : ms(row.decided_at),
  }
}
