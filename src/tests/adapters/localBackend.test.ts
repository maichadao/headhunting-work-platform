import 'fake-indexeddb/auto'
import { getBackend } from '../../adapters'
import { createLocalBackend } from '../../adapters/local'
import { makeJob } from '../helpers/factories'

let n = 0
const dbName = () => `backend-db-${++n}-${Math.random().toString(36).slice(2)}`

describe('createLocalBackend', () => {
  test('needs no login and always reports the same local member', async () => {
    const backend = createLocalBackend({ dbName: dbName(), llmDelayMs: 0 })
    expect(backend.requiresLogin).toBe(false)
    const user = await backend.auth.currentUser()
    expect(user).toEqual({ id: 'local', email: 'local@demo', name: '本地用户' })
    expect(await backend.auth.isMember(user!)).toBe(true)
  })

  test('signIn and signOut are harmless and onChange returns an unsubscribe function', async () => {
    const backend = createLocalBackend({ dbName: dbName(), llmDelayMs: 0 })
    await expect(backend.auth.signIn()).resolves.toBeUndefined()
    await expect(backend.auth.signOut()).resolves.toBeUndefined()
    expect((await backend.auth.currentUser())?.id).toBe('local')
    const off = backend.auth.onChange(() => {})
    expect(typeof off).toBe('function')
    expect(() => off()).not.toThrow()
  })

  test('its storage and llm work together', async () => {
    const backend = createLocalBackend({ dbName: dbName(), llmDelayMs: 0 })
    const job = makeJob()
    await backend.storage.saveJob(job)
    expect(await backend.storage.getJob(job.id)).toEqual(job)
    expect(typeof backend.llm.complete).toBe('function')
  })

  test('two backends on different database names do not share data', async () => {
    const a = createLocalBackend({ dbName: dbName(), llmDelayMs: 0 })
    const b = createLocalBackend({ dbName: dbName(), llmDelayMs: 0 })
    await a.storage.saveJob(makeJob())
    expect(await b.storage.listJobs()).toEqual([])
  })
})

describe('getBackend', () => {
  test('defaults to the local backend when VITE_BACKEND is not set', async () => {
    const backend = await getBackend(undefined)
    expect(backend.requiresLogin).toBe(false)
  })

  test('"local" gives the local backend', async () => {
    expect((await getBackend('local')).requiresLogin).toBe(false)
  })

  test('an unknown value is rejected with a message that names it', async () => {
    await expect(getBackend('bogus')).rejects.toThrow(/bogus/)
  })
})
