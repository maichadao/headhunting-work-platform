import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { getBackend } from '../adapters'
import type { Backend } from '../adapters/types'

const BackendContext = createContext<Backend | null>(null)

// One backend per page load. React StrictMode runs effects twice in development, and a second
// backend would mean a second SDK client with its own auth listeners.
let defaultBackend: Promise<Backend> | undefined

function loadDefaultBackend(): Promise<Backend> {
  defaultBackend ??= getBackend().catch((error: unknown) => {
    defaultBackend = undefined // let a later mount try again
    throw error
  })
  return defaultBackend
}

export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message.trim() : String(error)
}

/**
 * Gives the tree a Backend. With a `backend` prop (tests) it is used as is. Without one, the
 * implementation named by VITE_BACKEND is loaded first, and nothing renders until it is ready.
 */
export function BackendProvider({ backend, children }: { backend?: Backend; children: ReactNode }) {
  const [loaded, setLoaded] = useState<{ backend?: Backend; error?: string }>({})

  useEffect(() => {
    if (backend) return
    let alive = true
    loadDefaultBackend().then(
      (b) => alive && setLoaded({ backend: b }),
      (e: unknown) => alive && setLoaded({ error: errorMessage(e) }),
    )
    return () => {
      alive = false
    }
  }, [backend])

  const value = backend ?? loaded.backend
  if (value) return <BackendContext.Provider value={value}>{children}</BackendContext.Provider>
  if (loaded.error) return <p role="alert">应用初始化失败：{loaded.error}</p>
  return <p role="status">正在加载…</p>
}

export function useBackend(): Backend {
  const backend = useContext(BackendContext)
  if (!backend) throw new Error('useBackend 必须在 BackendProvider 内使用')
  return backend
}
