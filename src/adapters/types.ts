import type { Candidate, Job, Resume } from '../core/types'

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
  /** Deletes the job and its scoring rows. The library resumes stay: other jobs may still use them. */
  deleteJob(id: string): Promise<void>

  /** Everyone in the shared resume library, oldest first. */
  listResumes(): Promise<Resume[]>
  /** The library entry for a normalised file name, or null. The library's duplicate check. */
  getResumeByKey(fileKey: string): Promise<Resume | null>
  saveResume(resume: Resume): Promise<void>
  /** Deletes the resume, every job's scoring row for it, and the file. */
  deleteResume(id: string): Promise<void>

  listCandidates(jobId: string): Promise<Candidate[]>
  getCandidate(id: string): Promise<Candidate | null>
  saveCandidate(c: Candidate): Promise<void>
  /** Removes one job's scoring row. The library resume and its file stay. */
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
  /** One file per library resume, so the path carries the resume id and no job. */
  resumePath(userId: string, resumeId: string, fileName: string): string
}

export interface AppUser {
  id: string
  email: string
  name: string
}

/** A stranger's request to be added to the member list, waiting for an admin to decide. */
export interface JoinRequest {
  userId: string
  displayName: string
  status: 'pending' | 'approved' | 'rejected'
  requestedAt: number
  decidedAt: number | null
}

export interface Auth {
  currentUser(): Promise<AppUser | null>
  signIn(): Promise<void>
  signOut(): Promise<void>
  isMember(user: AppUser): Promise<boolean>
  /** Subscribe to sign-in / sign-out. Returns the unsubscribe function. */
  onChange(cb: (user: AppUser | null) => void): () => void
}

/**
 * Getting onto the member list without the administrator editing the database by hand: a
 * stranger asks, an admin decides. Separate from Auth because a backend may have login but no
 * such workflow, and the app then hides the screens instead of breaking.
 */
export interface Membership {
  /**
   * Whether `user` may approve other people. A failure to find out is `false`: not knowing is
   * never a yes.
   */
  isAdmin(user: AppUser): Promise<boolean>
  /** `user`'s own request, or null when they never asked. Also answers for existing members. */
  myJoinRequest(user: AppUser): Promise<JoinRequest | null>
  /**
   * Ask to be added. Asking twice returns the existing request instead of writing a second one,
   * so a double click cannot queue two approvals.
   */
  requestJoin(user: AppUser, displayName: string): Promise<JoinRequest>
  /** Admin only: every request still waiting, oldest first. */
  pendingJoinRequests(user: AppUser): Promise<JoinRequest[]>
  /**
   * Admin only: approve or reject one request. Approval also writes the members row, so the
   * person is a member on their next page load. Deciding twice is a no-op.
   */
  decideJoinRequest(user: AppUser, targetUserId: string, decision: 'approved' | 'rejected'): Promise<void>
}

export interface Backend {
  llm: LLMClient
  storage: Storage
  auth: Auth
  requiresLogin: boolean
  /** Absent when this backend has no member-request workflow; the admin screens are then hidden. */
  membership?: Membership
}
