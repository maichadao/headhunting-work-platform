import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppUser } from '../adapters/types'
import { errorMessage, useBackend } from '../hooks/useBackend'

type Gate =
  | { kind: 'checking' }
  | { kind: 'signedOut' }
  | { kind: 'denied'; user: AppUser }
  | { kind: 'failed'; stage: 'login' | 'member'; message: string }
  | { kind: 'member'; user: AppUser }

const CHECKING: Gate = { kind: 'checking' }
const SIGNED_OUT: Gate = { kind: 'signedOut' }

/** Membership is decided by email, so a changed email is a different person as far as the gate cares. */
const userKey = (user: AppUser): string => `${user.id}\n${user.email}`

/**
 * Lets only verified members see the app. `children` is called, and the app mounted, in one
 * state only: the user is signed in AND the member check answered yes. Every other state,
 * including "the check failed", shows a screen instead.
 *
 * Without login (the local backend) it passes the current user straight through.
 */
export function AuthGate({ children }: { children: (user: AppUser) => ReactNode }) {
  const { auth, requiresLogin } = useBackend()
  const [gate, setGate] = useState<Gate>(CHECKING)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const controls = useRef<{ leave(): void } | null>(null)

  useEffect(() => {
    let alive = true
    // Every decision takes a new number. A slow answer to an older question is dropped, so a
    // member check that finishes after a sign-out can never let the signed-out user in.
    let generation = 0
    let currentKey: string | null = null
    let initialDone = false
    let earlyUser: AppUser | null = null

    const show = (forGeneration: number, next: Gate): void => {
      if (alive && forGeneration === generation) setGate(next)
    }

    async function admit(user: AppUser): Promise<void> {
      const mine = ++generation
      currentKey = userKey(user)
      setGate(CHECKING)
      try {
        const member = await auth.isMember(user)
        show(mine, member ? { kind: 'member', user } : { kind: 'denied', user })
      } catch (e) {
        // Not knowing is not a yes.
        show(mine, { kind: 'failed', stage: 'member', message: errorMessage(e) })
      }
    }

    function leave(): void {
      generation++
      currentKey = null
      if (alive) setGate(SIGNED_OUT)
    }
    controls.current = { leave }

    async function start(): Promise<void> {
      const mine = ++generation
      try {
        const user = await auth.currentUser()
        initialDone = true
        if (!alive || mine !== generation) return
        if (!requiresLogin) {
          show(mine, user ? { kind: 'member', user } : { kind: 'failed', stage: 'login', message: '未登录' })
          return
        }
        // A sign-in announced while we were still reading the session counts if the read found nobody.
        const who = user ?? earlyUser
        if (who) await admit(who)
        else leave()
      } catch (e) {
        initialDone = true
        show(mine, { kind: 'failed', stage: 'login', message: errorMessage(e) })
      }
    }
    void start()

    const unsubscribe = requiresLogin
      ? auth.onChange((user) => {
          if (!alive) return
          if (!initialDone) {
            // start() is reading the session itself; remember a sign-in, ignore a "nobody".
            if (user) earlyUser = user
            return
          }
          if (!user) return leave()
          // A token refresh or profile update for the person already handled must not
          // re-run the check: that would unmount the whole app every hour.
          if (userKey(user) === currentKey) return
          void admit(user)
        })
      : () => {}

    return () => {
      alive = false
      controls.current = null
      unsubscribe()
    }
  }, [auth, requiresLogin, attempt])

  async function signIn(): Promise<void> {
    setBusy(true)
    setActionError(null)
    try {
      await auth.signIn()
      // The page is now leaving for the login site. Stay busy: a second sign-in call would
      // replace the one-time proof the first one stored, and the login would then fail.
    } catch (e) {
      setActionError(errorMessage(e))
      setBusy(false)
    }
  }

  async function signOut(): Promise<void> {
    setBusy(true)
    setActionError(null)
    try {
      await auth.signOut()
      controls.current?.leave()
    } catch (e) {
      setActionError(`退出登录失败：${errorMessage(e)}`)
    } finally {
      setBusy(false)
    }
  }

  function retry(): void {
    setActionError(null)
    setGate(CHECKING)
    setAttempt((n) => n + 1)
  }

  const actionProblem = actionError && (
    <p role="alert" className="err-text">
      {actionError}
    </p>
  )
  const loginButton = (
    <button type="button" className="btn primary" disabled={busy} onClick={() => void signIn()}>
      使用 WorkBuddy 登录
    </button>
  )
  const logoutButton = (
    <button type="button" className="btn" disabled={busy} onClick={() => void signOut()}>
      退出登录
    </button>
  )

  switch (gate.kind) {
    case 'member':
      return (
        requiresLogin ? (
          <div className="shell">
            <div className="topbar">
              <div className="userbar">
                <span>{gate.user.name || gate.user.email}</span>
                <button type="button" className="btn sm" disabled={busy} onClick={() => void signOut()}>
                  退出登录
                </button>
              </div>
              {actionProblem}
            </div>
            {children(gate.user)}
          </div>
        ) : (
          children(gate.user)
        )
      )
    case 'checking':
      return (
        <main className="gate">
          <p role="status">正在检查登录状态…</p>
        </main>
      )
    case 'signedOut':
      return (
        <main className="gate">
          <h1>简历智能筛选</h1>
          <p>团队内部工具，请使用 WorkBuddy 账号登录。</p>
          {loginButton}
          {actionProblem}
        </main>
      )
    case 'denied':
      return (
        <main className="gate">
          <h1>无权限</h1>
          <p>
            {gate.user.email
              ? `账号 ${gate.user.email} 不在成员名单中，请联系管理员`
              : '当前账号没有邮箱，无法确认是否在成员名单中，请联系管理员'}
          </p>
          {logoutButton}
          {actionProblem}
        </main>
      )
    case 'failed':
      return gate.stage === 'member' ? (
        <main className="gate">
          <h1>无法确认成员身份</h1>
          <p role="alert">{gate.message}</p>
          <div className="gate-actions">
            <button type="button" className="btn primary" onClick={retry}>
              重试
            </button>
            {logoutButton}
          </div>
          {actionProblem}
        </main>
      ) : (
        <main className="gate">
          <h1>无法确认登录状态</h1>
          <p role="alert">{gate.message}</p>
          <div className="gate-actions">
            <button type="button" className="btn" onClick={retry}>
              重试
            </button>
            {requiresLogin && loginButton}
          </div>
          {actionProblem}
        </main>
      )
  }
}
