import { useEffect, useState, type ReactNode } from 'react'
import type { AppUser } from '../adapters/types'
import { errorMessage, useBackend } from '../hooks/useBackend'

// PLACEHOLDER until Task 12: it passes the current user through and implements no login screen,
// no member check and no sign-out handling. Do not ship it with VITE_BACKEND=workbuddy.
export function AuthGate({ children }: { children: (user: AppUser) => ReactNode }) {
  const { auth } = useBackend()
  const [state, setState] = useState<{ user: AppUser | null; error?: string } | null>(null)

  useEffect(() => {
    let alive = true
    auth.currentUser().then(
      (user) => alive && setState({ user }),
      (e: unknown) => alive && setState({ user: null, error: errorMessage(e) }),
    )
    return () => {
      alive = false
    }
  }, [auth])

  if (!state) return <p role="status">正在检查登录状态…</p>
  if (!state.user) return <p role="alert">{state.error ?? '未登录'}</p>
  return <>{children(state.user)}</>
}
