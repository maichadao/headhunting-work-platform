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
  // `import.meta.env.VITE_BACKEND` is replaced when the app is built. In a build made with
  // VITE_BACKEND=local this condition is a constant false, so the bundler drops the import and
  // the SDK is not shipped at all. `name` alone could not do that: it is only known at run time.
  if (which === 'workbuddy' && import.meta.env.VITE_BACKEND !== 'local') {
    const { createWorkBuddyBackend } = await import('./workbuddy')
    return createWorkBuddyBackend()
  }
  throw new Error(`未知的 VITE_BACKEND：${which}（可选值：local、workbuddy）`)
}
