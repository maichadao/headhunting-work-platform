import type { Candidate, Job } from '../core/types'

/** Thrown by an LLMClient when the service asks the caller to slow down. */
export class RateLimitError extends Error {
  constructor(public retryAfterMs: number = 2000) {
    super('rate limited')
    this.name = 'RateLimitError'
  }
}

export interface LLMClient {
  /** Send one system + user prompt and return the model's raw text reply. */
  complete(system: string, user: string, opts?: { signal?: AbortSignal }): Promise<string>
}

export interface Storage {
  listJobs(): Promise<Job[]>
  getJob(id: string): Promise<Job | null>
  saveJob(job: Job): Promise<void>
  /** Cascades: also deletes the job's candidates and their resume files. */
  deleteJob(id: string): Promise<void>

  listCandidates(jobId: string): Promise<Candidate[]>
  getCandidate(id: string): Promise<Candidate | null>
  saveCandidate(c: Candidate): Promise<void>
  /** Also deletes the candidate's resume file. */
  deleteCandidate(id: string): Promise<void>
  /**
   * Take the scoring lease: only when no lease exists or the existing one started before
   * `staleBefore`. Writes scoringBy/scoringStartedAt and returns true; otherwise false.
   * Must be atomic so two members never both win.
   */
  claimCandidate(id: string, by: string, at: number, staleBefore: number): Promise<boolean>
  /**
   * Save `c` only while the stored candidate still carries the lease (by, at) taken with
   * claimCandidate. Returns false, and writes nothing, when the lease was taken over or the
   * candidate no longer exists. Atomic like claimCandidate. Every write made while holding a
   * lease goes through here, so a slow scorer can neither overwrite a colleague's newer result
   * nor bring back a candidate that was deleted in the meantime.
   */
  saveIfLeased(c: Candidate, by: string, at: number): Promise<boolean>

  uploadResume(path: string, file: Blob): Promise<void>
  resumeUrl(path: string): Promise<string>
  resumePath(userId: string, jobId: string, candidateId: string, fileName: string): string
}

export interface AppUser {
  id: string
  email: string
  name: string
}

export interface Auth {
  currentUser(): Promise<AppUser | null>
  signIn(): Promise<void>
  signOut(): Promise<void>
  isMember(user: AppUser): Promise<boolean>
  /** Subscribe to sign-in / sign-out. Returns the unsubscribe function. */
  onChange(cb: (user: AppUser | null) => void): () => void
}

export interface Backend {
  llm: LLMClient
  storage: Storage
  auth: Auth
  requiresLogin: boolean
}
