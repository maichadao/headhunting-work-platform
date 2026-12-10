import { useEffect, useRef } from 'react'
import type { AppUser } from '../adapters/types'
import type { JoinRequests } from '../hooks/useMembership'
import type { Session } from './AuthGate'
import { CopyableId } from './CopyableId'
import { MembersPanel } from './MembersPanel'
import { initialOf } from './TopBar'

export interface AccountPanelProps {
  user: AppUser
  session: Session
  isAdmin: boolean
  feed: JoinRequests
  onClose(): void
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  )
}

/**
 * Who you are, whether anyone is waiting to get in, and the way out. The admin section is not
 * rendered for a member at all: a disabled queue would look like a bug.
 */
export function AccountPanel({ user, session, isAdmin, feed, onClose }: AccountPanelProps) {
  const closeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeButton.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="drawer-mask on" onClick={onClose} data-testid="account-mask" />
      <aside className="account on" role="dialog" aria-modal="true" aria-label="账户">
        <header className="acct-head">
          <span className="acct-eyebrow">账户</span>
          <button ref={closeButton} type="button" className="iconbtn" aria-label="关闭账户面板" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <section className="acct-id" aria-label="身份">
          <span className="acct-face" aria-hidden="true">
            {initialOf(session.label)}
          </span>
          <div className="acct-who">
            <strong className="acct-title">{session.label}</strong>
            {isAdmin ? <span className="role admin">管理员</span> : <span className="role member">成员</span>}
          </div>
        </section>

        <div className="acct-field">
          <span className="acct-label">用户 ID</span>
          <CopyableId id={user.id} />
        </div>

        {isAdmin && (
          <div className="acct-members">
            <MembersPanel user={user} feed={feed} />
          </div>
        )}

        <footer className="acct-foot">
          {session.error && (
            <p role="alert" className="err-text">
              {session.error}
            </p>
          )}
          {session.canSignOut ? (
            <button type="button" className="btn" disabled={session.busy} onClick={session.signOut}>
              退出登录
            </button>
          ) : (
            <p className="hint">本地开发模式，未启用登录。</p>
          )}
        </footer>
      </aside>
    </>
  )
}
