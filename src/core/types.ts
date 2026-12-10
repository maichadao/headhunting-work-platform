export type DimensionKey =
  | 'education'
  | 'domain_fit'
  | 'experience'
  | 'skills'
  | 'achievements'
  | 'stability'
  | 'growth'
  | 'credentials'

export type Level = 1 | 2 | 3 | 4 | 5

export interface DimensionSetting {
  key: DimensionKey
  enabled: boolean
  level: Level
}

export interface Job {
  id: string
  title: string
  jd: string
  /** Bumped on every substantive JD edit; candidates scored against an older value are stale. */
  jdVersion: number
  dimensions: DimensionSetting[]
  createdAt: number
  updatedAt: number
}

export interface Evidence {
  quote: string
  /** True when the quote was found verbatim (ignoring whitespace) in the resume text. */
  verified: boolean
}

export interface DimensionScore {
  /** 0-10 integer, or null when the resume gives no information for this dimension. */
  score: number | null
  status: 'ok' | 'not_mentioned'
  reason: string
  evidence: Evidence[]
}

export type StoredStatus = 'parsing' | 'scoring' | 'done' | 'failed'
/** `stale` is never stored: it is derived from jdVersion by displayStatus(). */
export type DisplayStatus = StoredStatus | 'stale'

/**
 * One resume in the shared library. A resume belongs to no job: it is uploaded once and every
 * job may score it. The library is the reason the same file never has to be uploaded twice.
 */
export interface Resume {
  id: string
  name: string
  fileName: string
  /** Normalised file name: the library's duplicate key, so one file is stored once. */
  fileKey: string
  resumePath: string
  resumeText: string
  createdAt: number
  createdBy: string
}

export interface Candidate {
  id: string
  jobId: string
  /**
   * The library resume this row scores. Optional only because rows written before the library
   * existed carry none; every row created from now on has one.
   */
  resumeId?: string
  name: string
  fileName: string
  resumePath: string
  resumeText: string
  status: StoredStatus
  scoredJdVersion: number
  /** Scoring lease: who claimed this candidate, and when (ms). */
  scoringBy?: string
  scoringStartedAt?: number
  scores: Partial<Record<DimensionKey, DimensionScore>>
  summary: string
  error?: string
  createdAt: number
}

export interface ScoringResult {
  name: string
  summary: string
  scores: Partial<Record<DimensionKey, DimensionScore>>
}
