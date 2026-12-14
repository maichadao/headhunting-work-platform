// @vitest-environment jsdom
import { getBackend } from '../../adapters'

afterEach(() => {
  vi.resetModules()
  vi.doUnmock('../../adapters/workbuddy/config')
  vi.unstubAllEnvs()
})

async function withConfig(config: { endpoint: string; publishableKey: string; oauthRelayBaseUrl: string }) {
  vi.resetModules()
  vi.doMock('../../adapters/workbuddy/config', () => ({ publicConfig: config, MISSING_KEY_HINT: '（缺少 publishableKey 的提示）' }))
  return import('../../adapters/workbuddy/client')
}

describe('getCloud', () => {
  test('with the key still empty it says what is missing and how to fill it in', async () => {
    const { getCloud } = await withConfig({ endpoint: '', publishableKey: '', oauthRelayBaseUrl: '' })
    expect(() => getCloud()).toThrow('WorkBuddy 云服务未配置')
    expect(() => getCloud()).toThrow(/缺少 publishableKey 的提示/)
    expect(() => getCloud()).toThrow(/publishableKey/)
    expect(() => getCloud()).toThrow(/oauthRelayBaseUrl/)
  })

  test('a blank (spaces only) value counts as missing', async () => {
    const { getCloud } = await withConfig({ endpoint: '', publishableKey: '   ', oauthRelayBaseUrl: 'https://r.test/oauth' })
    expect(() => getCloud()).toThrow(/publishableKey/)
    expect(() => getCloud()).not.toThrow(/oauthRelayBaseUrl/)
  })

  test('an empty endpoint is allowed: the SDK then uses the page origin, which it recommends', async () => {
    const { getCloud } = await withConfig({ endpoint: '', publishableKey: 'wbpk_app_1', oauthRelayBaseUrl: 'https://r.test/oauth' })
    vi.stubGlobal('location', { origin: 'https://app.example.test' })
    try {
      expect(getCloud()).toBeDefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('the client is created once and reused', async () => {
    const { getCloud } = await withConfig({ endpoint: 'https://app.example.test', publishableKey: 'wbpk_app_1', oauthRelayBaseUrl: 'https://r.test/oauth' })
    expect(getCloud()).toBe(getCloud())
  })
})

describe('getBackend("workbuddy")', () => {
  test('is wired: with empty config it fails with the config message, not "unknown backend"', async () => {
    // Mocks the empty config instead of relying on this machine having none: .env.local carries
    // the real key, so the un-mocked module would be configured and the test would pass by luck.
    vi.resetModules()
    vi.doMock('../../adapters/workbuddy/config', () => ({
      publicConfig: { endpoint: '', publishableKey: '', oauthRelayBaseUrl: '' },
      MISSING_KEY_HINT: '（缺少 publishableKey 的提示）',
    }))
    const { getBackend: fresh } = await import('../../adapters')
    await expect(fresh('workbuddy')).rejects.toThrow('WorkBuddy 云服务未配置')
  })

  test('once configured it gives a backend that requires login', async () => {
    vi.resetModules()
    vi.doMock('../../adapters/workbuddy/config', () => ({
      publicConfig: { endpoint: 'https://app.example.test', publishableKey: 'wbpk_app_1', oauthRelayBaseUrl: 'https://r.test/oauth' },
    }))
    const { getBackend: fresh } = await import('../../adapters')
    const backend = await fresh('workbuddy')
    expect(backend.requiresLogin).toBe(true)
    expect(typeof backend.llm.complete).toBe('function')
    expect(typeof backend.storage.claimCandidate).toBe('function')
    expect(typeof backend.auth.isMember).toBe('function')
  })

  test('the error for an unknown name lists both valid ones', async () => {
    await expect(getBackend('bogus')).rejects.toThrow(/local.*workbuddy/)
  })
})
