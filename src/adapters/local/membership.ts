import type { JoinRequest, Membership } from '../types'

/**
 * Local development has no login, so the current user is always the admin and the member
 * screens can be built without a cloud account. Requests live in memory for the life of the
 * page and are never persisted.
 */
export function createLocalMembership(): Membership {
  const requests = new Map<string, JoinRequest>()

  return {
    isAdmin: async () => true,
    myJoinRequest: async (user) => requests.get(user.id.trim()) ?? null,
    requestJoin: async (user, displayName) => {
      const id = user.id.trim()
      const existing = requests.get(id)
      if (existing) return existing
      const request: JoinRequest = {
        userId: id,
        displayName: displayName.trim(),
        status: 'pending',
        requestedAt: Date.now(),
        decidedAt: null,
      }
      requests.set(id, request)
      return request
    },
    pendingJoinRequests: async () => [...requests.values()].filter((r) => r.status === 'pending'),
    decideJoinRequest: async (_user, targetUserId, decision) => {
      const request = requests.get(targetUserId.trim())
      if (!request) return
      requests.set(request.userId, { ...request, status: decision, decidedAt: Date.now() })
    },
  }
}
