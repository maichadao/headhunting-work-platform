import { useCallback, useEffect, useState } from 'react'
import type { AppUser, JoinRequest } from '../adapters/types'
import { errorMessage, useBackend } from './useBackend'

/**
 * Whether `user` may approve member requests. False until the backend says yes, and false when
 * it cannot say (no member workflow, a failed read, a different person): the admin screens are
 * only ever hidden by not knowing, never opened by it. The page is not the security boundary,
 * the database policies are.
 */
export function useIsAdmin(user: AppUser): boolean {
  const { membership } = useBackend()
  const [answer, setAnswer] = useState<{ userId: string; admin: boolean } | null>(null)

  useEffect(() => {
    if (!membership) return
    let alive = true
    membership.isAdmin(user).then(
      (admin) => alive && setAnswer({ userId: user.id, admin }),
      () => alive && setAnswer({ userId: user.id, admin: false }),
    )
    return () => {
      alive = false
    }
  }, [membership, user])

  return membership !== undefined && answer !== null && answer.userId === user.id && answer.admin
}

export interface JoinRequests {
  /** Requests still waiting. Possibly empty, and kept from the last good read when a reload fails. */
  requests: JoinRequest[]
  loading: boolean
  error: string | null
  reload(): void
  /** Resolves once the decision is stored and the request is off the list; rejects, leaving the list alone, when it fails. */
  decide(targetUserId: string, decision: 'approved' | 'rejected'): Promise<void>
}

/** The admin's list of waiting requests and the two ways to settle one. */
export function useJoinRequests(user: AppUser): JoinRequests {
  const { membership } = useBackend()
  const [state, setState] = useState<{ requests: JoinRequest[]; loading: boolean; error: string | null }>({
    requests: [],
    loading: membership !== undefined,
    error: null,
  })
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (!membership) return
    let alive = true
    setState((s) => ({ ...s, loading: true, error: null }))
    membership.pendingJoinRequests(user).then(
      (requests) => alive && setState({ requests, loading: false, error: null }),
      (e: unknown) => alive && setState((s) => ({ ...s, loading: false, error: `读取待审申请失败：${errorMessage(e)}` })),
    )
    return () => {
      alive = false
    }
  }, [membership, user, round])

  const reload = useCallback(() => setRound((n) => n + 1), [])

  const decide = useCallback(
    async (targetUserId: string, decision: 'approved' | 'rejected') => {
      if (!membership) throw new Error('当前后端不支持成员管理')
      await membership.decideJoinRequest(user, targetUserId, decision)
      setState((s) => ({ ...s, requests: s.requests.filter((r) => r.userId !== targetUserId) }))
    },
    [membership, user],
  )

  return { ...state, reload, decide }
}
