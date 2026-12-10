import { useRef, useState } from 'react'
import type { AppUser, JoinRequest } from '../adapters/types'
import { errorMessage, useBackend } from '../hooks/useBackend'
import { useJoinRequests, type JoinRequests } from '../hooks/useMembership'
import { CopyableId } from './CopyableId'
import { formatRequestTime } from './requestTime'

type Decision = 'approved' | 'rejected'

const LABEL: Record<Decision, string> = { approved: '通过', rejected: '拒绝' }

function RequestRow({ request, onDecide }: { request: JoinRequest; onDecide(targetUserId: string, decision: Decision): Promise<void> }) {
  const [deciding, setDeciding] = useState<Decision | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)

  async function decide(decision: Decision): Promise<void> {
    if (inFlight.current) return
    inFlight.current = true
    setDeciding(decision)
    setError(null)
    try {
      await onDecide(request.userId, decision) // on success the parent drops this row
    } catch (e) {
      setError(`${LABEL[decision]}失败：${errorMessage(e)}`)
    } finally {
      inFlight.current = false
      setDeciding(null)
    }
  }

  const name = request.displayName.trim()
  return (
    <li className="members-row">
      <div className="members-who">
        <strong>{name || '（未填写姓名）'}</strong>
        <CopyableId id={request.userId} />
        <small>申请于 {formatRequestTime(request.requestedAt)}</small>
      </div>
      <div className="members-actions">
        <button type="button" className="btn sm primary" disabled={deciding !== null} onClick={() => void decide('approved')}>
          通过
        </button>
        <button type="button" className="btn sm danger" disabled={deciding !== null} onClick={() => void decide('rejected')}>
          拒绝
        </button>
      </div>
      {error && (
        <p role="alert" className="err-text members-error">
          {error}
        </p>
      )}
    </li>
  )
}

/** The admin's queue of people asking to join. Renders nothing when the backend has no member workflow. */
function Queue({ feed }: { feed: JoinRequests }) {
  const { requests, loading, error, reload, decide } = feed
  return (
    <section className="panel" aria-label="成员管理">
      <div className="panel-head">
        <h3>成员管理 · 待审申请</h3>
        <button type="button" className="btn sm" disabled={loading} onClick={reload}>
          刷新
        </button>
      </div>
      {error && (
        <p role="alert" className="err-text">
          {error}
        </p>
      )}
      {loading && requests.length === 0 ? (
        <p role="status" className="hint">
          正在加载待审申请…
        </p>
      ) : requests.length > 0 ? (
        <ul className="members-list">
          {requests.map((request) => (
            <RequestRow key={request.userId} request={request} onDecide={decide} />
          ))}
        </ul>
      ) : (
        !error && <p className="hint">目前没有待审批的申请。</p>
      )}
    </section>
  )
}

/** Used when the page did not already hand in a feed: reads and polls on its own. */
function OwnFeed({ user }: { user: AppUser }) {
  return <Queue feed={useJoinRequests(user)} />
}

/**
 * `feed` lets the page keep one poll for both the badge on the entry button and this list, so a
 * request arriving while the page sits open still shows up without anyone pressing 刷新.
 */
export function MembersPanel({ user, feed }: { user: AppUser; feed?: JoinRequests }) {
  const { membership } = useBackend()
  if (!membership) return null
  return feed ? <Queue feed={feed} /> : <OwnFeed user={user} />
}
