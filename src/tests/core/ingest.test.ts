import 'fake-indexeddb/auto'
import { PARSE_ERROR_TEXT, MAX_FILE_BYTES } from '../../core/parse'
import { IngestError, ingestFiles } from '../../core/ingest'
import { makeJob } from '../helpers/factories'
import { fixtureFile, makeBackend } from '../helpers/backend'

const NOW = 7_000_000

describe('ingestFiles', () => {
  test('a PDF and a DOCX become two candidates waiting in scoring, with text and stored files', async () => {
    const backend = makeBackend()
    const job = makeJob({ jdVersion: 3 })
    const { created, skipped } = await ingestFiles([fixtureFile('sample.pdf'), fixtureFile('sample.docx')], job, backend, 'alice', () => NOW)
    expect(skipped).toEqual([])
    expect(created).toHaveLength(2)
    for (const c of created) {
      expect(c).toMatchObject({ jobId: job.id, status: 'scoring', scoredJdVersion: 3, scores: {}, summary: '', createdAt: NOW })
      expect(c.resumeText.length).toBeGreaterThan(50)
      expect(c.resumePath).toBe(backend.storage.resumePath('alice', c.resumeId ?? c.id, c.fileName))
      expect(await backend.storage.resumeUrl(c.resumePath)).toMatch(/^blob:/)
      expect(await backend.storage.getCandidate(c.id)).toEqual(c)
    }
    expect(created[0].resumeText).toContain('林晓雯')
    expect(created[1].resumeText).toContain('周明哲')
  })

  test('the name starts as the file name without noise, and ids are unique', async () => {
    const backend = makeBackend()
    const { created } = await ingestFiles([fixtureFile('sample.pdf', '林晓雯-简历.pdf'), fixtureFile('sample.docx', '周明哲_简历.docx')], makeJob(), backend, 'alice')
    expect(created.map((c) => c.name)).toEqual(['林晓雯', '周明哲'])
    expect(new Set(created.map((c) => c.id)).size).toBe(2)
  })

  test('the same file name uploaded to the same job again is skipped as a duplicate, with no new candidate', async () => {
    const backend = makeBackend()
    const job = makeJob()
    await ingestFiles([fixtureFile('sample.pdf')], job, backend, 'alice')
    const again = await ingestFiles([fixtureFile('sample.pdf')], job, backend, 'alice')
    expect(again.created).toEqual([])
    expect(again.skipped).toEqual([{ fileName: 'sample.pdf', reason: 'duplicate' }])
    expect(await backend.storage.listCandidates(job.id)).toHaveLength(1)
  })

  test('a duplicate is skipped even when it only differs in letter case', async () => {
    const backend = makeBackend()
    const job = makeJob()
    await ingestFiles([fixtureFile('sample.pdf', '林晓雯.PDF')], job, backend, 'alice')
    const again = await ingestFiles([fixtureFile('sample.pdf', '林晓雯.pdf')], job, backend, 'alice')
    expect(again.skipped).toHaveLength(1)
  })

  test('two files with the same name inside one upload: the first is created, the second is skipped', async () => {
    const backend = makeBackend()
    const job = makeJob()
    const { created, skipped } = await ingestFiles([fixtureFile('sample.pdf'), fixtureFile('sample.pdf')], job, backend, 'alice')
    expect(created).toHaveLength(1)
    expect(skipped).toEqual([{ fileName: 'sample.pdf', reason: 'duplicate' }])
    expect(await backend.storage.listCandidates(job.id)).toHaveLength(1)
  })

  test('the same file name in a different job is created normally', async () => {
    const backend = makeBackend()
    const jobA = makeJob()
    const jobB = makeJob()
    await ingestFiles([fixtureFile('sample.pdf')], jobA, backend, 'alice')
    const other = await ingestFiles([fixtureFile('sample.pdf')], jobB, backend, 'alice')
    expect(other.created).toHaveLength(1)
    expect(other.skipped).toEqual([])
  })

  test('an earlier failed upload of that name does not block uploading a good file with the same name', async () => {
    const backend = makeBackend()
    const job = makeJob()
    const bad = await ingestFiles([fixtureFile('scanned.pdf', 'a.pdf')], job, backend, 'alice')
    expect(bad.created[0].status).toBe('failed')
    const again = await ingestFiles([fixtureFile('sample.pdf', 'a.pdf')], job, backend, 'alice')
    expect(again.skipped).toEqual([])
    expect(again.created).toHaveLength(1)
    expect(again.created[0].status).toBe('scoring')
    expect(await backend.storage.listCandidates(job.id)).toHaveLength(2)
  })

  test('two broken files with the same name in one upload are both reported as failed, not as duplicates', async () => {
    const backend = makeBackend()
    const { created, skipped } = await ingestFiles([fixtureFile('scanned.pdf', 'a.pdf'), fixtureFile('scanned.pdf', 'a.pdf')], makeJob(), backend, 'alice')
    expect(created.map((c) => c.status)).toEqual(['failed', 'failed'])
    expect(skipped).toEqual([])
  })

  test('a .doc file becomes a failed candidate with the unsupported-type text and is not for the queue', async () => {
    const backend = makeBackend()
    const job = makeJob()
    const { created } = await ingestFiles([fixtureFile('legacy.doc')], job, backend, 'alice', () => NOW)
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ status: 'failed', error: PARSE_ERROR_TEXT.unsupported_type, resumeText: '', createdAt: NOW })
    expect(await backend.storage.getCandidate(created[0].id)).toEqual(created[0])
  })

  test('a scanned PDF becomes a failed candidate with the no-text message, and its original is still stored', async () => {
    const backend = makeBackend()
    const { created } = await ingestFiles([fixtureFile('scanned.pdf')], makeJob(), backend, 'alice')
    expect(created[0]).toMatchObject({ status: 'failed', error: PARSE_ERROR_TEXT.no_text })
    expect(await backend.storage.resumeUrl(created[0].resumePath)).toMatch(/^blob:/)
  })

  test('a file over 20 MB fails with the too-large text and is neither read nor uploaded', async () => {
    const backend = makeBackend()
    let read = false
    const huge = {
      name: 'big.pdf',
      size: MAX_FILE_BYTES + 1,
      type: 'application/pdf',
      arrayBuffer: async () => {
        read = true
        return new ArrayBuffer(0)
      },
    } as unknown as File
    const { created } = await ingestFiles([huge], makeJob(), backend, 'alice')
    expect(created[0]).toMatchObject({ status: 'failed', error: PARSE_ERROR_TEXT.too_large })
    expect(read).toBe(false)
    expect(created[0].resumePath).toBe('') // nothing was stored, so there is no path to delete later
    await expect(backend.storage.resumeUrl(created[0].resumePath)).rejects.toThrow()
  })

  test('one bad file does not stop the good ones in the same upload', async () => {
    const backend = makeBackend()
    const { created } = await ingestFiles([fixtureFile('legacy.doc'), fixtureFile('sample.pdf'), fixtureFile('scanned.pdf')], makeJob(), backend, 'alice')
    expect(created.map((c) => c.status)).toEqual(['failed', 'scoring', 'failed'])
  })

  test('an empty list creates nothing', async () => {
    const backend = makeBackend()
    const job = makeJob()
    expect(await ingestFiles([], job, backend, 'alice')).toEqual({ created: [], skipped: [] })
  })

  test('candidates created in one upload keep the upload order in createdAt', async () => {
    const backend = makeBackend()
    let t = 100
    const { created } = await ingestFiles([fixtureFile('sample.pdf'), fixtureFile('sample.docx')], makeJob(), backend, 'alice', () => t++)
    expect(created.map((c) => c.createdAt)).toEqual([100, 101])
  })

  test('a storage failure while saving the file makes that candidate failed with the reason, and the rest go on', async () => {
    const backend = makeBackend()
    const realUpload = backend.storage.uploadResume.bind(backend.storage)
    backend.storage.uploadResume = async (path, file) => {
      if (path.includes('sample.pdf')) throw new Error('quota exceeded')
      return realUpload(path, file)
    }
    const { created } = await ingestFiles([fixtureFile('sample.pdf'), fixtureFile('sample.docx')], makeJob(), backend, 'alice')
    expect(created.map((c) => c.status)).toEqual(['failed', 'scoring'])
    expect(created[0].error).toContain('quota exceeded')
    expect(await backend.storage.getCandidate(created[0].id)).toEqual(created[0])
  })

  test('the file is saved to storage even if text extraction fails afterwards, so it can be downloaded', async () => {
    const backend = makeBackend()
    const junk = new File([new TextEncoder().encode('not a pdf '.repeat(20))], 'broken.pdf')
    const { created } = await ingestFiles([junk], makeJob(), backend, 'alice')
    expect(created[0]).toMatchObject({ status: 'failed', error: PARSE_ERROR_TEXT.corrupt })
    expect(await backend.storage.resumeUrl(created[0].resumePath)).toMatch(/^blob:/)
  })
})

describe('ingestFiles when saving a candidate fails part way', () => {
  test('the candidates already saved are handed back with the error, and the files after it are not processed', async () => {
    const backend = makeBackend()
    const real = backend.storage.saveCandidate.bind(backend.storage)
    let saves = 0
    backend.storage.saveCandidate = async (c) => {
      if (++saves === 2) throw new Error('db down')
      return real(c)
    }
    const files = [fixtureFile('sample.pdf', 'a.pdf'), fixtureFile('sample.docx', 'b.docx'), fixtureFile('sample.pdf', 'c.pdf')]
    const error = await ingestFiles(files, makeJob(), backend, 'alice', () => NOW).then(
      () => null,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(IngestError)
    const failure = error as IngestError
    expect(failure.message).toContain('db down')
    expect(failure.created.map((c) => c.fileName)).toEqual(['a.pdf'])
    expect(failure.created[0]).toMatchObject({ status: 'scoring' })
    expect(await backend.storage.listCandidates(failure.created[0].jobId)).toHaveLength(1)
    expect(failure.notProcessed).toEqual(['b.docx', 'c.pdf'])
  })

  test('the duplicates found before the failure are still reported', async () => {
    const backend = makeBackend()
    const job = makeJob()
    await ingestFiles([fixtureFile('sample.pdf', 'same.pdf')], job, backend, 'alice', () => NOW)
    const real = backend.storage.saveCandidate.bind(backend.storage)
    backend.storage.saveCandidate = async () => {
      throw new Error('db down')
    }
    const error = (await ingestFiles([fixtureFile('sample.pdf', 'same.pdf'), fixtureFile('sample.docx', 'new.docx')], job, backend, 'alice').catch((e: unknown) => e)) as IngestError
    expect(error).toBeInstanceOf(IngestError)
    expect(error.skipped).toEqual([{ fileName: 'same.pdf', reason: 'duplicate' }])
    expect(error.created).toEqual([])
    backend.storage.saveCandidate = real
  })
})

describe('ingestFiles: a file that was never stored has no path', () => {
  test('an upload error leaves resumePath empty, so deleting the candidate never asks the storage to remove a missing file', async () => {
    const backend = makeBackend()
    backend.storage.uploadResume = async () => {
      throw new Error('quota exceeded')
    }
    const { created } = await ingestFiles([fixtureFile('sample.pdf')], makeJob(), backend, 'alice')
    expect(created[0]).toMatchObject({ status: 'failed', resumePath: '' })
    expect(created[0].error).toContain('quota exceeded')
  })

  test('a stored file keeps its path, even when its text could not be read', async () => {
    const backend = makeBackend()
    const { created } = await ingestFiles([fixtureFile('scanned.pdf')], makeJob(), backend, 'alice')
    expect(created[0].status).toBe('failed')
    expect(created[0].resumePath).not.toBe('')
    expect(await backend.storage.resumeUrl(created[0].resumePath)).toMatch(/^blob:/)
  })
})
