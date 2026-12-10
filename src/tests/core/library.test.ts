import 'fake-indexeddb/auto'
import { ingestFiles } from '../../core/ingest'
import { addLibraryToJob, missingFromJob } from '../../core/library'
import { fixtureFile, makeBackend } from '../helpers/backend'
import { makeJob } from '../helpers/factories'

const NOW = 9_000_000

describe('the shared resume library', () => {
  test('the same file uploaded to a second job is linked, not stored twice', async () => {
    const backend = makeBackend()
    const first = makeJob({ title: '数据分析师' })
    const second = makeJob({ title: '风控专员' })
    const file = fixtureFile('sample.pdf')

    const a = await ingestFiles([file], first, backend, 'alice', () => NOW)
    const b = await ingestFiles([file], second, backend, 'alice', () => NOW)

    expect(b.skipped).toEqual([])
    expect(b.created).toHaveLength(1)
    expect(b.created[0].resumeId).toBe(a.created[0].resumeId)
    expect(b.created[0].resumePath).toBe(a.created[0].resumePath)
    expect(b.created[0].id).not.toBe(a.created[0].id)
    expect(await backend.storage.listResumes()).toHaveLength(1)
  })

  test('the same file uploaded twice to one job is a duplicate', async () => {
    const backend = makeBackend()
    const job = makeJob()
    const file = fixtureFile('sample.pdf')

    await ingestFiles([file], job, backend, 'alice', () => NOW)
    const again = await ingestFiles([file], job, backend, 'alice', () => NOW)

    expect(again.created).toEqual([])
    expect(again.skipped).toEqual([{ fileName: 'sample.pdf', reason: 'duplicate' }])
  })

  test('the same file under a new name is still one person', async () => {
    const backend = makeBackend()
    const job = makeJob()
    const original = fixtureFile('sample.pdf')
    const renamed = new File([await original.arrayBuffer()], '林晓雯-简历.pdf', { type: 'application/pdf' })

    const first = await ingestFiles([original], job, backend, 'alice', () => NOW)
    const again = await ingestFiles([renamed], job, backend, 'alice', () => NOW)

    expect(first.created).toHaveLength(1)
    // Same bytes, so the library already has this person: a rename is not a second upload.
    expect(again.created).toEqual([])
    expect(again.skipped).toEqual([{ fileName: '林晓雯-简历.pdf', reason: 'duplicate' }])
    expect(await backend.storage.listResumes()).toHaveLength(1)
  })

  test('a resume this job already scores is not missing, and a failed row is', async () => {
    const backend = makeBackend()
    const job = makeJob()
    const { created } = await ingestFiles([fixtureFile('sample.pdf'), fixtureFile('sample.docx')], job, backend, 'alice', () => NOW)
    const resumes = await backend.storage.listResumes()
    expect(resumes).toHaveLength(2)

    expect(missingFromJob(resumes, created)).toEqual([])

    const failed = { ...created[0], status: 'failed' as const }
    expect(missingFromJob(resumes, [failed, created[1]]).map((r) => r.id)).toEqual([created[0].resumeId])
  })

  test('addLibraryToJob writes one scoring row per missing resume and uploads nothing', async () => {
    const backend = makeBackend()
    const source = makeJob({ title: '数据分析师' })
    const target = makeJob({ title: '风控专员' })
    await ingestFiles([fixtureFile('sample.pdf')], source, backend, 'alice', () => NOW)
    const resumes = await backend.storage.listResumes()

    const created = await addLibraryToJob(target, resumes, backend, () => NOW + 1)

    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({
      jobId: target.id,
      resumeId: resumes[0].id,
      name: resumes[0].name,
      resumePath: resumes[0].resumePath,
      resumeText: resumes[0].resumeText,
      status: 'scoring',
      scoredJdVersion: target.jdVersion,
    })
    expect(await backend.storage.listCandidates(target.id)).toHaveLength(1)
    expect(await backend.storage.listResumes()).toHaveLength(1)
    // A second call has nothing left to add.
    expect(await addLibraryToJob(target, resumes, backend, () => NOW + 2)).toEqual([])
  })
})
