import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { AppUser, JoinRequest, Membership } from '../adapters/types'
import { errorMessage, useBackend } from '../hooks/useBackend'
import { CopyableId } from './CopyableId'
import { formatRequestTime } from './requestTime'

type View = { kind: 'loading' } | { kind: 'ready'; request: JoinRequest | null; loadError: string | null }

const LOADING: View = { kind: 'loading' }

const arrow = (
  <svg width="18" height="10" viewBox="0 0 18 10" aria-hidden="true" focusable="false">
    <path d="M12 1l5 4-5 4M0 5h17" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </svg>
)

function RequestState({ request }: { request: JoinRequest }) {
  switch (request.status) {
    case 'pending':
      return (
        <p role="status" className="gate-request-state">
          <span>已提交，等待管理员审批</span>
          <small>提交于 {formatRequestTime(request.requestedAt)}</small>
        </p>
      )
    case 'rejected':
      return (
        <p role="status" className="gate-request-state">
          申请已被拒绝，请联系管理员
        </p>
      )
    case 'approved':
      return (
        <p role="status" className="gate-request-state">
          已通过，请刷新页面
        </p>
      )
  }
}

function RequestForm({ user, membership }: { user: AppUser; membership: Membership }) {
  const id = user.id.trim()
  const nameId = useId()
  const [view, setView] = useState<View>(LOADING)
  const [name, setName] = useState(user.name)
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const submitting = useRef(false)

  useEffect(() => {
    if (id === '') return
    let alive = true
    membership.myJoinRequest(user).then(
      (request) => alive && setView({ kind: 'ready', request, loadError: null }),
      (e: unknown) => alive && setView({ kind: 'ready', request: null, loadError: `查询申请状态失败：${errorMessage(e)}` }),
    )
    return () => {
      alive = false
    }
  }, [membership, user, id])

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (submitting.current) return // a second click before the first answer must not ask twice
    submitting.current = true
    setBusy(true)
    setSubmitError(null)
    try {
      const request = await membership.requestJoin(user, name)
      setView({ kind: 'ready', request, loadError: null })
    } catch (e) {
      setSubmitError(`提交失败：${errorMessage(e)}`)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  if (id === '') {
    return (
      <div className="gate-request">
        <p role="alert" className="gate-problem">
          当前账号没有可用的用户标识，无法提交申请，请联系管理员
        </p>
      </div>
    )
  }

  return (
    <div className="gate-request">
      <div>
        <span className="gate-label">你的用户 ID</span>
        <CopyableId id={id} buttonClass="gate-link" />
      </div>
      {view.kind === 'loading' ? (
        <p role="status" className="gate-request-state">
          正在查询申请状态…
        </p>
      ) : (
        <>
          {view.loadError && (
            <p role="alert" className="gate-problem">
              {view.loadError}
            </p>
          )}
          {view.request ? (
            <RequestState request={view.request} />
          ) : (
            <form className="gate-form" onSubmit={(event) => void submit(event)}>
              <div>
                <label className="gate-label" htmlFor={nameId}>
                  姓名（选填）
                </label>
                <input id={nameId} className="gate-input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
              </div>
              <button type="submit" className="gate-cta" disabled={busy}>
                <span>申请加入</span>
                {arrow}
              </button>
              {submitError && (
                <p role="alert" className="gate-problem">
                  {submitError}
                </p>
              )}
            </form>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Shown on the 无权限 screen: the person's own user id to copy, and a way to ask an admin to add
 * them. Renders nothing when the backend has no member-request workflow, which leaves the plain
 * "contact the admin" screen. Keyed by user id so a different account never inherits another's form.
 */
export function RequestAccess({ user }: { user: AppUser }) {
  const { membership } = useBackend()
  if (!membership) return null
  return <RequestForm key={user.id} user={user} membership={membership} />
}
