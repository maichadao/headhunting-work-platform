import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppUser } from '../adapters/types'
import { errorMessage, useBackend } from '../hooks/useBackend'
import { RequestAccess } from './RequestAccess'

type Gate =
  | { kind: 'checking' }
  | { kind: 'signedOut' }
  | { kind: 'denied'; user: AppUser }
  | { kind: 'failed'; stage: 'login' | 'member'; message: string }
  | { kind: 'member'; user: AppUser }

/**
 * What the app shell may do on behalf of the signed-in person. Handed to `children` instead of
 * the app reaching for `auth` itself: signing out has to go back through the gate, otherwise the
 * gate would keep the old user on screen.
 */
export interface Session {
  user: AppUser
  /** `user.name`, or the email when there is no name: what the top bar shows. */
  label: string
  signOut(): void
  /** A sign-out is running; the control should stay disabled. */
  busy: boolean
  /** Why the last sign-out failed, shown next to the control. */
  error: string | null
  /** False on the local backend: there is no session to leave. */
  canSignOut: boolean
}

const CHECKING: Gate = { kind: 'checking' }
const SIGNED_OUT: Gate = { kind: 'signedOut' }

/** Membership is decided by user id, so a changed id is a different person as far as the gate cares. */
const userKey = (user: AppUser): string => `${user.id}\n${user.email}`

/**
 * The left panel of the login screen: three sheets going through a ranking, drawn in markup so it
 * stays crisp at any size and needs no image. Purely decorative, so it is hidden from screen readers.
 */
function GateArt() {
  return (
    <aside className="gate-art" aria-hidden="true">
      <span className="gate-spine">内部工具 · 成员制</span>
      <div className="gate-stack">
        <div className="gate-sheet gate-sheet-3" />
        <div className="gate-sheet gate-sheet-2" />
        <div className="gate-sheet gate-sheet-1">
          <div className="gate-sheet-head">
            <span className="gate-sheet-name">候选人 01</span>
            <span className="gate-sheet-score">92.0</span>
          </div>
          <span className="gate-sheet-line" style={{ width: '82%' }} />
          <span className="gate-sheet-line" style={{ width: '64%' }} />
          <span className="gate-sheet-line" style={{ width: '71%' }} />
          <div className="gate-sheet-dims">
            <i className="fill" />
            <i className="fill" />
            <i className="fill" />
            <i />
            <i />
          </div>
          <div className="gate-sheet-bar">
            <i />
          </div>
          <span className="gate-sheet-note">匹配度 · 技术深度 · 项目经验</span>
          <span className="gate-sheet-rule" />
          <span className="gate-sheet-line" style={{ width: '88%' }} />
          <span className="gate-sheet-line" style={{ width: '73%' }} />
          <span className="gate-sheet-line" style={{ width: '54%' }} />
          <div className="gate-sheet-tags">
            <i>PDF</i>
            <i>已解析</i>
            <i>已打分</i>
          </div>
        </div>
      </div>
      <div className="gate-ruler" />
      <p className="gate-caption">共享人才库 · 五个维度 · 一次排序</p>
    </aside>
  )
}

/** Every logged-out screen shares one frame: the ranking panel on the left, the action on the right. */
function GateShell({ children }: { children: ReactNode }) {
  return (
    <div className="gate">
      <GateArt />
      <main className="gate-panel">
        <div className="gate-inner">{children}</div>
        <p className="gate-foot">仅成员可访问 · 登录后校验成员名单</p>
      </main>
    </div>
  )
}

const arrow = (
  <svg width="18" height="10" viewBox="0 0 18 10" aria-hidden="true" focusable="false">
    <path d="M12 1l5 4-5 4M0 5h17" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </svg>
)

/**
 * Lets only verified members see the app. `children` is called, and the app mounted, in one
 * state only: the user is signed in AND the member check answered yes. Every other state,
 * including "the check failed", shows a screen instead.
 *
 * The app owns its own frame (top bar, account panel); the gate only hands it the signed-in
 * person plus the one action that has to come back through the gate: signing out.
 *
 * Without login (the local backend) it passes the current user straight through.
 */
export function AuthGate({ children }: { children: (user: AppUser, session: Session) => ReactNode }) {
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
    <p role="alert" className="gate-problem">
      {actionError}
    </p>
  )
  const loginButton = (
    <button type="button" className="gate-cta" disabled={busy} onClick={() => void signIn()}>
      <span>使用 WorkBuddy 登录</span>
      {arrow}
    </button>
  )
  const logoutButton = (
    <button type="button" className="gate-link" disabled={busy} onClick={() => void signOut()}>
      退出登录
    </button>
  )
  const retryButton = (
    <button type="button" className="gate-link" onClick={retry}>
      重试
    </button>
  )

  switch (gate.kind) {
    case 'member': {
      const session: Session = {
        user: gate.user,
        label: gate.user.name || gate.user.email,
        signOut: () => void signOut(),
        busy,
        error: actionError,
        canSignOut: requiresLogin,
      }
      return <>{children(gate.user, session)}</>
    }
    case 'checking':
      return (
        <GateShell>
          <p className="gate-eyebrow">正在校验身份</p>
          <h1>简历智能筛选</h1>
          <p role="status" className="gate-status">
            正在检查登录状态…
          </p>
          <div className="gate-loader" aria-hidden="true" />
        </GateShell>
      )
    case 'signedOut':
      return (
        <GateShell>
          <p className="gate-eyebrow">简历筛选 · 内部工具</p>
          <h1>简历智能筛选</h1>
          <p className="gate-lede">团队内部工具，请使用 WorkBuddy 账号登录。</p>
          <div className="gate-actions">{loginButton}</div>
          {actionProblem}
          <dl className="gate-meta">
            <div>
              <dt>准入</dt>
              <dd>成员白名单</dd>
            </div>
            <div>
              <dt>数据</dt>
              <dd>云端按账号隔离</dd>
            </div>
            <div>
              <dt>模型</dt>
              <dd>平台大模型</dd>
            </div>
          </dl>
        </GateShell>
      )
    case 'denied':
      return (
        <GateShell>
          <p className="gate-eyebrow">身份未通过</p>
          <h1>无权限</h1>
          <p className="gate-lede">
            {gate.user.email
              ? `账号 ${gate.user.email} 不在成员名单中，可以提交加入申请，或直接联系管理员`
              : '你还不在成员名单中，可以提交加入申请，或直接联系管理员'}
          </p>
          <RequestAccess user={gate.user} />
          <div className="gate-actions">{logoutButton}</div>
          {actionProblem}
        </GateShell>
      )
    case 'failed':
      return gate.stage === 'member' ? (
        <GateShell>
          <p className="gate-eyebrow">身份未通过</p>
          <h1>无法确认成员身份</h1>
          <p role="alert" className="gate-problem">
            {gate.message}
          </p>
          <div className="gate-actions">
            {retryButton}
            {logoutButton}
          </div>
          {actionProblem}
        </GateShell>
      ) : (
        <GateShell>
          <p className="gate-eyebrow">身份未通过</p>
          <h1>无法确认登录状态</h1>
          <p role="alert" className="gate-problem">
            {gate.message}
          </p>
          <div className="gate-actions">
            {retryButton}
            {requiresLogin && loginButton}
          </div>
          {actionProblem}
        </GateShell>
      )
  }
}
