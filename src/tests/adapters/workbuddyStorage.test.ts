import type { DatabaseCloud, DbError, DbResult, Query, StorageCloud, StorageError } from '../../adapters/workbuddy/cloud'
import { createWorkBuddyStorage } from '../../adapters/workbuddy/storage'
import { candidateToRow, jobToRow } from '../../adapters/workbuddy/mapping'
import { makeCandidate, makeJob } from '../helpers/factories'

interface Call {
  table: string
  op: 'select' | 'upsert' | 'update' | 'delete'
  arg?: unknown
  chain: Array<[string, ...unknown[]]>
}

/** A database stub: records every query chain and answers from a queue of results. */
function fakeCloud(answers: DbResult[] = [], storageErrors: Record<string, StorageError | null> = {}) {
  const calls: Call[] = []
  const log: string[] = []
  const pending = [...answers]
  const removed: string[][] = []
  const uploaded: Array<{ path: string; options: unknown }> = []

  function query(call: Call): Query {
    const builder: Query = {
      select: (columns) => (call.chain.push(['select', columns]), builder),
      eq: (column, value) => (call.chain.push(['eq', column, value]), builder),
      or: (filter) => (call.chain.push(['or', filter]), builder),
      order: (column, options) => (call.chain.push(['order', column, options]), builder),
      limit: (count) => (call.chain.push(['limit', count]), builder),
      then: (onFulfilled, onRejected) => {
        log.push(`db:${call.table}.${call.op}`)
        return Promise.resolve(pending.shift() ?? { data: [], error: null }).then(onFulfilled, onRejected)
      },
    }
    return builder
  }
  const start = (table: string, op: Call['op'], arg?: unknown) => {
    const call: Call = { table, op, arg, chain: [] }
    calls.push(call)
    return query(call)
  }
  const cloud: DatabaseCloud & StorageCloud = {
    database: {
      from: (table) => ({
        select: (columns) => start(table, 'select', columns),
        upsert: (row) => start(table, 'upsert', row),
        update: (values) => start(table, 'update', values),
        delete: () => start(table, 'delete'),
      }),
    },
    storage: {
      upload: async (path, _body, options) => {
        uploaded.push({ path, options })
        return { data: {}, error: storageErrors.upload ?? null }
      },
      createSignedUrl: async () => ({ data: storageErrors.sign ? null : { signedUrl: 'https://signed/x' }, error: storageErrors.sign ?? null }),
      remove: async (paths) => {
        log.push('storage.remove')
        removed.push(paths)
        return { data: {}, error: storageErrors.remove ?? null }
      },
      sharedPath: (owner, relative) => `shared/${owner}/${relative}`,
    },
  }
  return { cloud, calls, log, removed, uploaded }
}

const ok = (data: unknown): DbResult => ({ data, error: null })
const fail = (message: string): DbResult => ({ data: null, error: { message } as DbError })

describe('claimCandidate', () => {
  test('one row updated → true', async () => {
    const { cloud } = fakeCloud([ok([{ id: 'c1' }])])
    expect(await createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, 700)).toBe(true)
  })

  test('no row updated (a colleague holds a live lease) → false', async () => {
    const { cloud } = fakeCloud([ok([])])
    expect(await createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, 700)).toBe(false)
  })

  test('writes my id and time, only for this candidate, and only if there is no lease or it began before staleBefore', async () => {
    const { cloud, calls } = fakeCloud([ok([{ id: 'c1' }])])
    await createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, 700)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ table: 'candidates', op: 'update', arg: { scoring_by: 'alice', scoring_started_at: 1000 } })
    expect(calls[0].chain).toEqual([
      ['eq', 'id', 'c1'],
      ['or', 'scoring_started_at.is.null,scoring_started_at.lt.700'],
      ['select', 'id'],
    ])
  })

  test('a lease exactly staleBefore old stays held, like the local backend (lt, not lte)', async () => {
    const { cloud, calls } = fakeCloud([ok([])])
    await createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, 700)
    const filter = calls[0].chain.find(([name]) => name === 'or')![1] as string
    expect(filter).toContain('.lt.700')
    expect(filter).not.toContain('lte')
  })

  test('a database error is thrown, not read as "someone else has it"', async () => {
    const { cloud } = fakeCloud([fail('permission denied')])
    await expect(createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, 700)).rejects.toThrow('permission denied')
  })

  test('a staleBefore that is not a number is refused before anything is sent', async () => {
    const { cloud, calls } = fakeCloud()
    await expect(createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, Number.NaN)).rejects.toThrow('staleBefore')
    await expect(createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, Number('1);drop' as unknown as string))).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  test('a candidate id with filter punctuation is passed as a value, never joined into the or string', async () => {
    const { cloud, calls } = fakeCloud([ok([])])
    await createWorkBuddyStorage(cloud).claimCandidate('x,id.neq.0', 'alice', 1000, 700)
    expect(calls[0].chain[0]).toEqual(['eq', 'id', 'x,id.neq.0'])
    expect(calls[0].chain[1]).toEqual(['or', 'scoring_started_at.is.null,scoring_started_at.lt.700'])
  })
})

describe('resumePath', () => {
  test('starts with the shared path of the uploader and replaces spaces and slashes in the file name', () => {
    const { cloud } = fakeCloud()
    const path = createWorkBuddyStorage(cloud).resumePath('u1', 'job1', 'cand1', '林晓雯 简历/最新版.pdf')
    expect(path).toBe('shared/u1/resumes/job1/cand1-林晓雯_简历_最新版.pdf')
    expect(path.startsWith('shared/u1/')).toBe(true)
    expect(path.split('/')).toHaveLength(5)
  })

  test('uses the same rule as the local backend, so one name looks the same in both', async () => {
    const { createLocalStorage } = await import('../../adapters/local/storage')
    const { cloud } = fakeCloud()
    const name = 'a b/c\\d%e..f.pdf'
    const wb = createWorkBuddyStorage(cloud).resumePath('u', 'j', 'c', name)
    const local = createLocalStorage(`x-${Math.random()}`).resumePath('u', 'j', 'c', name)
    expect(wb.replace(/^shared\//, '')).toBe(local)
  })
})

describe('deleteJob', () => {
  test('removes the files first, then the candidates, then the job', async () => {
    const { cloud, log, removed } = fakeCloud([ok([{ resume_path: 'shared/u/a.pdf' }, { resume_path: 'shared/u/b.pdf' }]), ok([]), ok([])])
    await createWorkBuddyStorage(cloud).deleteJob('job1')
    expect(log).toEqual(['db:candidates.select', 'storage.remove', 'db:candidates.delete', 'db:jobs.delete'])
    expect(removed).toEqual([['shared/u/a.pdf', 'shared/u/b.pdf']])
  })

  test('a job with no candidates skips the file removal (the SDK rejects an empty list)', async () => {
    const { cloud, log } = fakeCloud([ok([]), ok([]), ok([])])
    await createWorkBuddyStorage(cloud).deleteJob('job1')
    expect(log).toEqual(['db:candidates.select', 'db:candidates.delete', 'db:jobs.delete'])
  })

  test('if removing files fails nothing is deleted from the database', async () => {
    const { cloud, log } = fakeCloud([ok([{ resume_path: 'p' }])], { remove: { message: 'denied' } })
    await expect(createWorkBuddyStorage(cloud).deleteJob('job1')).rejects.toThrow('denied')
    expect(log).toEqual(['db:candidates.select', 'storage.remove'])
  })

  test('deletes only rows of that job', async () => {
    const { cloud, calls } = fakeCloud([ok([]), ok([]), ok([])])
    await createWorkBuddyStorage(cloud).deleteJob('job1')
    expect(calls.map((c) => [c.table, c.op, c.chain.find(([n]) => n === 'eq')])).toEqual([
      ['candidates', 'select', ['eq', 'job_id', 'job1']],
      ['candidates', 'delete', ['eq', 'job_id', 'job1']],
      ['jobs', 'delete', ['eq', 'id', 'job1']],
    ])
  })
})

describe('deleteCandidate', () => {
  test('removes the file, then the row', async () => {
    const { cloud, log, removed } = fakeCloud([ok([{ resume_path: 'shared/u/a.pdf' }]), ok([])])
    await createWorkBuddyStorage(cloud).deleteCandidate('c1')
    expect(log).toEqual(['db:candidates.select', 'storage.remove', 'db:candidates.delete'])
    expect(removed).toEqual([['shared/u/a.pdf']])
  })

  test('a candidate that is already gone is not an error', async () => {
    const { cloud, log } = fakeCloud([ok([]), ok([])])
    await createWorkBuddyStorage(cloud).deleteCandidate('c1')
    expect(log).toEqual(['db:candidates.select', 'db:candidates.delete'])
  })
})

describe('reading and saving', () => {
  test('a database error is thrown with its message, never swallowed', async () => {
    const storage = (answer: DbResult) => createWorkBuddyStorage(fakeCloud([answer]).cloud)
    await expect(storage(fail('db down')).listJobs()).rejects.toThrow('db down')
    await expect(storage(fail('db down')).getJob('j')).rejects.toThrow('db down')
    await expect(storage(fail('db down')).saveJob(makeJob())).rejects.toThrow('db down')
    await expect(storage(fail('db down')).listCandidates('j')).rejects.toThrow('db down')
    await expect(storage(fail('db down')).getCandidate('c')).rejects.toThrow('db down')
    await expect(storage(fail('db down')).saveCandidate(makeCandidate())).rejects.toThrow('db down')
  })

  test('listJobs maps rows to jobs, newest edit first', async () => {
    const job = makeJob({ jdVersion: 3 })
    const { cloud, calls } = fakeCloud([ok([jobToRow(job)])])
    expect(await createWorkBuddyStorage(cloud).listJobs()).toEqual([job])
    expect(calls[0]).toMatchObject({ table: 'jobs', op: 'select' })
    expect(calls[0].chain).toContainEqual(['order', 'updated_at', { ascending: false }])
  })

  test('getJob and getCandidate return null when no row matches', async () => {
    const { cloud } = fakeCloud([ok([]), ok([])])
    const storage = createWorkBuddyStorage(cloud)
    expect(await storage.getJob('nope')).toBeNull()
    expect(await storage.getCandidate('nope')).toBeNull()
  })

  test('saveCandidate upserts the snake_case row, with null for a cleared lease', async () => {
    const c = makeCandidate({ status: 'done' })
    const { cloud, calls } = fakeCloud([ok([])])
    await createWorkBuddyStorage(cloud).saveCandidate(c)
    expect(calls[0]).toMatchObject({ table: 'candidates', op: 'upsert', arg: candidateToRow(c) })
    expect((calls[0].arg as Record<string, unknown>).scoring_by).toBeNull()
  })

  test('listCandidates asks for one job, oldest first', async () => {
    const c = makeCandidate()
    const { cloud, calls } = fakeCloud([ok([candidateToRow(c)])])
    expect(await createWorkBuddyStorage(cloud).listCandidates('job-x')).toEqual([c])
    expect(calls[0].chain).toEqual(expect.arrayContaining([['eq', 'job_id', 'job-x'], ['order', 'created_at', undefined]]))
  })

  test('a result with no data array reads as no rows', async () => {
    const { cloud } = fakeCloud([ok(null)])
    expect(await createWorkBuddyStorage(cloud).listJobs()).toEqual([])
  })
})

describe('files', () => {
  test('uploadResume sends the file once, without overwriting, with its content type', async () => {
    const { cloud, uploaded } = fakeCloud()
    await createWorkBuddyStorage(cloud).uploadResume('shared/u/a.pdf', new File(['x'], 'a.pdf', { type: 'application/pdf' }))
    expect(uploaded).toEqual([{ path: 'shared/u/a.pdf', options: { contentType: 'application/pdf', upsert: false } }])
  })

  test('a File with no type gets one from its extension', async () => {
    const { cloud, uploaded } = fakeCloud()
    await createWorkBuddyStorage(cloud).uploadResume('shared/u/a.docx', new File(['x'], 'a.docx'))
    expect((uploaded[0].options as { contentType: string }).contentType).toContain('wordprocessingml')
  })

  test('an upload error is thrown with its message', async () => {
    const { cloud } = fakeCloud([], { upload: { message: 'file too large' } })
    await expect(createWorkBuddyStorage(cloud).uploadResume('p', new File(['x'], 'a.pdf'))).rejects.toThrow('file too large')
  })

  test('resumeUrl returns the signed address', async () => {
    expect(await createWorkBuddyStorage(fakeCloud().cloud).resumeUrl('shared/u/a.pdf')).toBe('https://signed/x')
  })

  test('resumeUrl throws when signing fails', async () => {
    const { cloud } = fakeCloud([], { sign: { message: 'no such object' } })
    await expect(createWorkBuddyStorage(cloud).resumeUrl('p')).rejects.toThrow('no such object')
  })
})

describe('saveIfLeased', () => {
  test('updates only the row of this candidate that still carries my lease, and asks for the row back', async () => {
    const { cloud, calls } = fakeCloud([ok([{ id: 'c1' }])])
    const c = makeCandidate({ id: 'c1', summary: '结果' })
    expect(await createWorkBuddyStorage(cloud).saveIfLeased(c, 'alice', 1000)).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ table: 'candidates', op: 'update' })
    expect(calls[0].arg).toMatchObject({ summary: '结果', scoring_by: null, scoring_started_at: null })
    expect(calls[0].arg).not.toHaveProperty('id')
    expect(calls[0].chain).toEqual([
      ['eq', 'id', 'c1'],
      ['eq', 'scoring_by', 'alice'],
      ['eq', 'scoring_started_at', 1000],
      ['select', 'id'],
    ])
  })

  test('no row matched (taken over or deleted) → false', async () => {
    const { cloud } = fakeCloud([ok([])])
    expect(await createWorkBuddyStorage(cloud).saveIfLeased(makeCandidate(), 'alice', 1000)).toBe(false)
  })

  test('a database error is thrown, not read as "the lease was lost"', async () => {
    const { cloud } = fakeCloud([fail('permission denied')])
    await expect(createWorkBuddyStorage(cloud).saveIfLeased(makeCandidate(), 'alice', 1000)).rejects.toThrow('permission denied')
  })
})
