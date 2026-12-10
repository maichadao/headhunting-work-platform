import type { Session } from './AuthGate'

export interface TopBarProps {
  session: Session
  /** People waiting for approval. Only an admin ever gets a number; the badge is hidden at 0. */
  waiting: number
  open: boolean
  onToggle(): void
}

/** The first visible character of the display label, for the round avatar. */
export function initialOf(label: string): string {
  const first = Array.from(label.trim())[0] ?? '?'
  return first.toUpperCase()
}

/** The one geometric mark in the product: three ranked lines with the leader marked. */
function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <rect x="1.5" y="2.5" width="11" height="1.4" fill="currentColor" />
      <rect x="1.5" y="9.3" width="8" height="1.4" fill="currentColor" opacity=".55" />
      <rect x="1.5" y="16.1" width="5" height="1.4" fill="currentColor" opacity=".3" />
      <circle cx="15.4" cy="3.2" r="2.1" fill="currentColor" />
    </svg>
  )
}

/**
 * The app frame: product mark on the left, the person on the right. Signing out is not here —
 * it lives inside the account panel, one level down, so nobody hits it by accident.
 */
export function TopBar({ session, waiting, open, onToggle }: TopBarProps) {
  const label = session.label
  return (
    <header className="appbar">
      <div className="brand">
        <BrandMark />
        <h1 className="brand-name">简历筛选</h1>
      </div>
      <button
        type="button"
        className={open ? 'acct on' : 'acct'}
        aria-expanded={open}
        aria-label={waiting > 0 ? `账户 ${label}，${waiting} 条待审申请` : `账户 ${label}`}
        onClick={onToggle}
      >
        <span className="acct-avatar" aria-hidden="true">
          {initialOf(label)}
          {waiting > 0 && <i className="acct-dot">{waiting > 9 ? '9+' : waiting}</i>}
        </span>
        <span className="acct-name">{label}</span>
        <svg className="acct-chev" viewBox="0 0 10 6" aria-hidden="true" focusable="false">
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
    </header>
  )
}
