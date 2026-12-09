import type { Backend } from './types'

/**
 * Pick the backend named by VITE_BACKEND (default "local"). Each implementation is loaded with
 * a dynamic import so a build only bundles the one it uses.
 */
export async function getBackend(name: string | undefined = import.meta.env.VITE_BACKEND): Promise<Backend> {
  const which = name ? name : 'local'
  if (which === 'local') {
    const { createLocalBackend } = await import('./local')
    return createLocalBackend()
  }
  throw new Error(`未知的 VITE_BACKEND：${which}（可选值：local）`)
}
