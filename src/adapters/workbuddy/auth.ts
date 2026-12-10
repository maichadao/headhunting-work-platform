import type { AppUser, Auth } from '../types'
import type { AuthCloud, CloudUserLike, DatabaseCloud, DbResult } from './cloud'

/** What the adapter needs from the browser; a test passes its own. */
export interface Page {
  readonly location: { search: string; hash: string; pathname: string; assign(url: string): void }
  readonly history: { replaceState(data: unknown, unused: string, url: string): void }
}

// The relay puts these on the landing URL. Anything else in the query (a share code, say) is kept.
// `error` and `error_description` come back when the user refuses on the authorisation page.
const CALLBACK_PARAMS = ['code', 'state', 'provider', 'error', 'error_description']

function pickEmail(raw: Record<string, unknown> | undefined): string {
  if (!raw) return ''
  const direct = raw['email']
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim()
  const metadata = raw['user_metadata']
  if (metadata && typeof metadata === 'object') {
    const nested = (metadata as Record<string, unknown>)['email']
    if (typeof nested === 'string' && nested.trim() !== '') return nested.trim()
  }
  return ''
}

function toAppUser(user: CloudUserLike): AppUser {
  const email = (user.email ?? '').trim() || pickEmail(user.raw)
  return { id: user.id, email, name: user.name ?? email }
}

function withoutCallbackParams(page: Page): string {
  const params = new URLSearchParams(page.location.search)
  for (const key of CALLBACK_PARAMS) params.delete(key)
  const query = params.toString()
  return `${page.location.pathname}${query ? `?${query}` : ''}${page.location.hash}`
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message.trim() : String(error)
}

/**
 * Login through the WorkBuddy account. Membership is a row in the `members` table, so the
 * server (not this code) decides who may read anything else.
 */
export function createWorkBuddyAuth(cloud: AuthCloud & DatabaseCloud, page: Page = window): Auth {
  let callbackError: string | null = null

  // If the page was opened by the login redirect, exchange its code for a session first and
  // clean the URL. Done once, and everything that reads the session waits for it.
  const ready: Promise<void> = (async () => {
    const params = new URLSearchParams(page.location.search)
    if (!params.has('code') && !params.has('state') && !params.has('error')) return
    try {
      const { error } = await cloud.auth.handleWorkBuddyCallback(page.location.search)
      if (error) callbackError = error.message
    } catch (e) {
      callbackError = messageOf(e)
    }
    // The code works once, so the URL is cleaned whether or not the exchange worked.
    page.history.replaceState(null, '', withoutCallbackParams(page))
  })()

  // WorkBuddy OAuth sessions carry the profile in `user.name`/`user.raw`, but `getSession()`
  // deliberately omits `email`. The members table is keyed by email, so resolve it once through
  // `getUser()` (which reads /auth/v1/user/me and does populate email) and reuse it.
  let resolvedEmail: string | null = null
  async function completeUser(user: CloudUserLike): Promise<AppUser> {
    const appUser = toAppUser(user)
    if (appUser.email !== '') return appUser
    if (!cloud.auth.getUser) return appUser
    if (resolvedEmail === null) {
      const { data, error } = await cloud.auth.getUser()
      resolvedEmail = error || !data ? '' : toAppUser(data).email
    }
    return { ...appUser, email: resolvedEmail ?? '' }
  }

  return {
    async currentUser() {
      await ready
      // Sticky until the next sign-in attempt, so a re-mount of the login gate shows the same reason.
      if (callbackError) throw new Error(`登录失败：${callbackError}`)
      const { data, error } = await cloud.auth.getSession()
      if (error) throw new Error(`读取登录状态失败：${error.message}`)
      return data ? await completeUser(data.user) : null
    },

    async signIn() {
      callbackError = null
      const { data, error } = await cloud.auth.signInWithOAuth({ provider: 'workbuddy' })
      if (error || !data) throw new Error(`无法发起登录：${error?.message ?? '服务没有返回登录地址'}`)
      page.location.assign(data.url)
    },

    async signOut() {
      // The SDK clears the local session whatever the server answers, so a server error is not a failure to sign out.
      await cloud.auth.signOut()
    },

    async isMember(user) {
      // WorkBuddy account login does not expose an email, so membership is keyed by the stable
      // provider user id (JWT sub). Exact match: no pattern matching.
      // WorkBuddy account login exposes no email. Membership is keyed by the provider user id
      // (JWT sub), stored verbatim in members.user_id. Exact match; the id may contain ':'.
      const id = user.id.trim()
      if (id === '') return false
      const result: DbResult = await cloud.database.from('members').select('user_id').eq('user_id', id).limit(1)
      if (result.error) throw new Error(`无法确认成员身份：${result.error.message}`)
      return Array.isArray(result.data) && result.data.length > 0
    },

    onChange(callback) {
      let active = true
      const unsubscribe = cloud.auth.onAuthStateChange((_event, session) => {
        // Hold events back until a pending login exchange has finished, so the page does not flash the login screen.
        void ready.then(() => {
          if (active) callback(session ? toAppUser(session.user) : null)
        })
      })
      return () => {
        active = false
        unsubscribe()
      }
    },
  }
}
