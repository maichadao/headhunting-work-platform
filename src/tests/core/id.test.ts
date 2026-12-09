import { newId } from '../../core/id'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('newId', () => {
  test('returns UUID-shaped strings', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  })

  test('is unique across many calls', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newId()))
    expect(ids.size).toBe(2000)
  })

  test('still works where crypto.randomUUID is missing (non-secure page)', () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array<ArrayBuffer>) => real.getRandomValues(a) })
    const id = newId()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newId()).not.toBe(id)
  })

  test('throws a clear error when no crypto is available at all', () => {
    vi.stubGlobal('crypto', undefined)
    expect(() => newId()).toThrow(/crypto/)
  })
})
