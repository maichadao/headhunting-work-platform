import type { Backend } from '../adapters/types'
import { newId } from './id'
import { nameFromFileName } from './names'
import { MAX_FILE_BYTES, ParseError, parseResume } from './parse'
import type { Candidate, Job, Resume } from './types'

export interface SkippedFile {
  fileName: string
  reason: 'duplicate'
}

export interface IngestResult {
  created: Candidate[]
  skipped: SkippedFile[]
}

/**
 * Saving a candidate failed part way through a batch. What was already saved is in `created`
 * (those candidates exist and the caller must show and queue them), `skipped` holds the
 * duplicates found so far, and `notProcessed` lists the files that were not tried because the
 * storage is not answering.
 */
export class IngestError extends Error {
  constructor(
    cause: unknown,
    public created: Candidate[],
    public skipped: SkippedFile[],
    public notProcessed: string[],
  ) {
    super(errorText(cause), { cause })
    this.name = 'IngestError'
  }
}

// Case and Unicode normalisation: macOS hands out decomposed names, other systems composed ones.
const nameKey = (fileName: string): string => fileName.normalize('NFC').toLowerCase()

/**
 * The library's identity for a file: a hash of its bytes, not its name. Two people both sending
 * "简历.pdf" are two people; the same file forwarded under a new name is still one.
 */
async function fileKeyOf(file: File): Promise<string> {
  if (typeof crypto === 'undefined' || crypto.subtle === undefined) return `name:${nameKey(file.name)}`
  const bytes = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message.trim() : '未知错误'
}

/**
 * Turn uploaded files into candidates of `job`, adding anything new to the shared resume library.
 * A file already in the library is linked to this job instead of being uploaded again, so the
 * same person is stored once while every job keeps its own scores for them.
 *
 * A readable resume is created as `scoring` and waits for the queue. Anything else (wrong type,
 * too large, no text, damaged) is created as `failed` with the reason, so the user sees it in
 * the list and may upload it again under the same name. A file this job already scored is
 * skipped, unless the earlier row failed.
 */
export async function ingestFiles(
  files: File[],
  job: Job,
  backend: Backend,
  userId: string,
  now: () => number = Date.now,
): Promise<IngestResult> {
  const { storage } = backend
  const created: Candidate[] = []
  const skipped: SkippedFile[] = []
  if (files.length === 0) return { created, skipped }

  const library = await storage.listResumes()
  const inLibrary = new Map(library.map((r) => [r.fileKey, r]))
  // A file this job already scores is a duplicate, whatever it is called now. A failed row
  // counts as nothing, so the same file may be tried again.
  const scored = new Set(
    (await storage.listCandidates(job.id))
      .filter((c) => c.status !== 'failed')
      .map((c) => c.resumeId ?? c.id),
  )

  for (const [at, file] of files.entries()) {
    // A file over the limit is rejected without being read at all, so it gets no hash.
    const key = file.size > MAX_FILE_BYTES ? `name:${nameKey(file.name)}` : await fileKeyOf(file)
    const existing = inLibrary.get(key)
    if (existing !== undefined && scored.has(existing.id)) {
      skipped.push({ fileName: file.name, reason: 'duplicate' })
      continue
    }
    try {
      const candidate = await ingestOne(file, job, backend, userId, key, now(), existing)
      if (candidate.status !== 'failed' && candidate.resumeId !== undefined) {
        scored.add(candidate.resumeId)
        inLibrary.set(key, {
          id: candidate.resumeId,
          name: candidate.name,
          fileName: candidate.fileName,
          fileKey: key,
          resumePath: candidate.resumePath,
          resumeText: candidate.resumeText,
          createdAt: candidate.createdAt,
          createdBy: userId,
        })
      }
      created.push(candidate)
    } catch (error) {
      throw new IngestError(error, created, skipped, files.slice(at).map((f) => f.name))
    }
  }
  return { created, skipped }
}

/**
 * One file into a scoring row. `existing` is the library entry carrying the same file name: it is
 * reused untouched when it already holds text, and read again only when the earlier attempt could
 * not parse it. A failed read leaves nothing in the library, so the same name can be retried.
 */
async function ingestOne(
  file: File,
  job: Job,
  backend: Backend,
  userId: string,
  fileKey: string,
  createdAt: number,
  existing?: Resume,
): Promise<Candidate> {
  const { storage } = backend
  const candidateId = newId()
  const resumeId = existing?.id ?? candidateId
  // Empty until the file is really stored: a path to a file that does not exist would leave the
  // library row pointing at nothing.
  let resumePath = existing?.resumePath ?? ''
  let resumeText = existing?.resumeText ?? ''
  let error: string | undefined
  const readable = resumeText !== ''

  // Keep the original even when its text cannot be read, so a person can still open it.
  // A file over the limit is not read or uploaded at all.
  if (!readable && file.size <= MAX_FILE_BYTES) {
    const path = resumePath || storage.resumePath(userId, resumeId, file.name)
    try {
      await storage.uploadResume(path, file)
      resumePath = path
    } catch (uploadError) {
      error = `简历文件保存失败：${errorText(uploadError)}`
    }
  }

  if (error === undefined && !readable) {
    try {
      resumeText = await parseResume(file)
    } catch (parseError) {
      error = parseError instanceof ParseError ? parseError.message : `无法读取文件：${errorText(parseError)}`
    }
  }

  if (error !== undefined) {
    // Nothing usable was read, so nothing enters the library: the row stays in this job only and
    // deleting it also removes the file it managed to store.
    const failed: Candidate = {
      id: candidateId,
      jobId: job.id,
      name: nameFromFileName(file.name),
      fileName: file.name,
      resumePath,
      resumeText,
      status: 'failed',
      scoredJdVersion: job.jdVersion,
      scores: {},
      summary: '',
      createdAt,
      error,
    }
    await storage.saveCandidate(failed)
    return failed
  }

  const resume: Resume = {
    id: resumeId,
    name: existing?.name ?? nameFromFileName(file.name),
    fileName: file.name,
    fileKey,
    resumePath,
    resumeText,
    createdAt: existing?.createdAt ?? createdAt,
    createdBy: existing?.createdBy || userId,
  }
  await storage.saveResume(resume)

  const candidate: Candidate = {
    id: candidateId,
    jobId: job.id,
    resumeId,
    name: resume.name,
    fileName: file.name,
    resumePath,
    resumeText,
    status: 'scoring',
    scoredJdVersion: job.jdVersion,
    scores: {},
    summary: '',
    createdAt,
  }
  await storage.saveCandidate(candidate)
  return candidate
}
