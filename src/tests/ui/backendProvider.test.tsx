// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { render, screen, waitFor } from '@testing-library/react'
import { BackendProvider, useBackend } from '../../hooks/useBackend'
import { makeBackend } from '../helpers/backend'

function Probe() {
  const backend = useBackend()
  return <p>requiresLogin={String(backend.requiresLogin)}</p>
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('BackendProvider', () => {
  test('gives children the backend it was handed, at once', () => {
    render(
      <BackendProvider backend={makeBackend()}>
        <Probe />
      </BackendProvider>,
    )
    expect(screen.getByText('requiresLogin=false')).toBeTruthy()
  })

  // Runs before the success case below on purpose: a failed load clears the module's cache,
  // so the next test loads again. If the order were reversed the cached backend would be reused.
  test('an unknown VITE_BACKEND shows the error instead of a blank page', async () => {
    vi.stubEnv('VITE_BACKEND', 'nonsense')
    render(
      <BackendProvider>
        <Probe />
      </BackendProvider>,
    )
    expect(screen.getByRole('status').textContent).toContain('正在加载')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('nonsense')
  })

  test('without a backend prop the one named by VITE_BACKEND is loaded (local by default)', async () => {
    vi.stubEnv('VITE_BACKEND', '')
    render(
      <BackendProvider>
        <Probe />
      </BackendProvider>,
    )
    await waitFor(() => expect(screen.getByText('requiresLogin=false')).toBeTruthy())
  })

  test('useBackend outside a provider throws a clear message', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(() => render(<Probe />)).toThrow('BackendProvider')
    } finally {
      spy.mockRestore()
    }
  })
})
