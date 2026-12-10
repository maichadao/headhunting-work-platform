import type { AppUser, JoinRequest, Membership } from '../types'
import type { DatabaseCloud, DbResult } from './cloud'
import { JOIN_COLUMNS, rowToJoinRequest, type JoinRow } from './mapping'

const rowsOf = <T>(data: unknown): T[] => (Array.isArray(data) ? (data as T[]) : [])

/** Requests and members are keyed by the provider user id, which is never empty for a session. */
function idOf(user: AppUser): string {
  const id = user.id.trim()
  if (id === '') throw new Error('当前账号没有可用的用户标识')
  return id
}

/**
 * Member requests against the `join_requests` and `members` tables. Every rule here is a
 * convenience on top of the row level policies: the policies, not this code, decide who may
 * read or write what, so a caller that skips these checks still gets nothing back.
 */
export function createWorkBuddyMembership(cloud: DatabaseCloud): Membership {
  async function findRequest(userId: string): Promise<JoinRequest | null> {
    const result: DbResult = await cloud.database.from('join_requests').select(JOIN_COLUMNS).eq('user_id', userId).limit(1)
    if (result.error) throw new Error(`无法读取加入申请：${result.error.message}`)
    const rows = rowsOf<JoinRow>(result.data)
    return rows.length > 0 ? rowToJoinRequest(rows[0]) : null
  }

  return {
    async isAdmin(user) {
      // Not knowing is not a yes: a failed read answers false, which hides the admin screens.
      const id = user.id.trim()
      if (id === '') return false
      const result: DbResult = await cloud.database.from('members').select('is_admin').eq('user_id', id).limit(1)
      if (result.error) return false
      const rows = rowsOf<{ is_admin?: boolean }>(result.data)
      return rows.length > 0 && rows[0].is_admin === true
    },

    async myJoinRequest(user) {
      const id = user.id.trim()
      if (id === '') return null
      return findRequest(id)
    },

    async requestJoin(user, displayName) {
      const id = idOf(user)
      // Asking twice keeps the first request: its name and time are the honest record, and one
      // row per person means one decision to make.
      const existing = await findRequest(id)
      if (existing) return existing
      const row = {
        user_id: id,
        display_name: displayName.trim(),
        status: 'pending' as const,
        requested_at: new Date().toISOString(),
        decided_at: null,
      }
      const result: DbResult = await cloud.database.from('join_requests').upsert(row).select(JOIN_COLUMNS)
      if (result.error) {
        // Two tabs can race to insert; the primary key rejects the loser. Read the winner instead.
        const winner = await findRequest(id)
        if (winner) return winner
        throw new Error(`无法提交加入申请：${result.error.message}`)
      }
      const rows = rowsOf<JoinRow>(result.data)
      if (rows.length > 0) return rowToJoinRequest(rows[0])
      return { userId: id, displayName: row.display_name, status: 'pending', requestedAt: Date.parse(row.requested_at), decidedAt: null }
    },

    async pendingJoinRequests() {
      // The policies decide what comes back: an admin sees every waiting request, anyone else
      // only their own, so no extra check is needed here.
      const result: DbResult = await cloud.database
        .from('join_requests')
        .select(JOIN_COLUMNS)
        .eq('status', 'pending')
        .order('requested_at', { ascending: true })
      if (result.error) throw new Error(`无法读取加入申请：${result.error.message}`)
      return rowsOf<JoinRow>(result.data).map(rowToJoinRequest)
    },

    async decideJoinRequest(user, targetUserId, decision) {
      const admin = idOf(user)
      const target = targetUserId.trim()
      if (target === '') throw new Error('缺少要审批的用户标识')
      const request = await findRequest(target)
      // Gone means someone else settled it and a stale list is on screen; say so instead of
      // silently reporting success.
      if (!request) throw new Error('这条申请已不存在，请刷新列表')

      if (decision === 'approved') {
        // Write the member row first, then the decision. If the second step fails the request
        // stays pending and the admin can retry; the other order leaves someone "approved" who
        // still cannot get in, and no longer appears on the list to be fixed.
        const already = await cloud.database.from('members').select('user_id').eq('user_id', target).limit(1)
        if (already.error) throw new Error(`无法确认成员名单：${already.error.message}`)
        if (rowsOf(already.data).length === 0) {
          const written: DbResult = await cloud.database
            .from('members')
            .upsert({ user_id: target, display_name: request.displayName, is_admin: false })
          if (written.error) throw new Error(`无法写入成员名单：${written.error.message}`)
        }
      }

      // No status filter: a retry after a partial failure has to be able to settle the row.
      const decided: DbResult = await cloud.database
        .from('join_requests')
        .update({ status: decision, decided_at: new Date().toISOString(), decided_by: admin })
        .eq('user_id', target)
      if (decided.error) throw new Error(`无法更新加入申请：${decided.error.message}`)
    },
  }
}
