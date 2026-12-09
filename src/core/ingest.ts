import type { Backend } from '../adapters/types'
import { newId } from './id'
import { nameFromFileName } from './names'
import { MAX_FILE_BYTES, ParseError, parseResume } from './parse'
import type { Candidate, Job } from './types'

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

function errorText(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message.trim() : '未知错误'
}

/**
 * Turn uploaded files into candidates of `job` and save them. A readable resume is created as
 * `scoring` and waits for the queue. Anything else (wrong type, too large, no text, damaged) is
 * created as `failed` with the reason, so the user sees it in the list. A file whose name
 * matches a candidate already in the job is skipped, unless that earlier candidate failed.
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

  // A failed upload may be retried under the same name, so only working candidates block a name.
  const taken = new Set((await storage.listCandidates(job.id)).filter((c) => c.status !== 'failed').map((c) => nameKey(c.fileName)))

  for (const [at, file] of files.entries()) {
    if (taken.has(nameKey(file.name))) {
      skipped.push({ fileName: file.name, reason: 'duplicate' })
      continue
    }
    try {
      const candidate = await ingestOne(file, job, backend, userId, now())
      if (candidate.status !== 'failed') taken.add(nameKey(file.name))
      created.push(candidate)
    } catch (error) {
      throw new IngestError(error, created, skipped, files.slice(at).map((f) => f.name))
    }
  }
  return { created, skipped }
}

async function ingestOne(file: File, job: Job, backend: Backend, userId: string, createdAt: number): Promise<Candidate> {
  const { storage } = backend
  const id = newId()
  // Empty until the file is really stored: a path to a file that does not exist would make deleting
  // the candidate depend on how the storage answers a missing file.
  let resumePath = ''
  let resumeText = ''
  let error: string | undefined

  // Keep the original even when its text cannot be read, so a person can still open it.
  // A file over the limit is not read or uploaded at all.
  if (file.size <= MAX_FILE_BYTES) {
    const path = storage.resumePath(userId, job.id, id, file.name)
    try {
      await storage.uploadResume(path, file)
      resumePath = path
    } catch (uploadError) {
      error = `简历文件保存失败：${errorText(uploadError)}`
    }
  }

  if (error === undefined) {
    try {
      resumeText = await parseResume(file)
    } catch (parseError) {
      error = parseError instanceof ParseError ? parseError.message : `无法读取文件：${errorText(parseError)}`
    }
  }

  const candidate: Candidate = {
    id,
    jobId: job.id,
    name: nameFromFileName(file.name),
    fileName: file.name,
    resumePath,
    resumeText,
    status: error === undefined ? 'scoring' : 'failed',
    scoredJdVersion: job.jdVersion,
    scores: {},
    summary: '',
    createdAt,
    ...(error === undefined ? {} : { error }),
  }
  await storage.saveCandidate(candidate)
  return candidate
}
