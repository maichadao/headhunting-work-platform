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

function toAppUser(user: CloudUserLike): AppUser {
  const email = user.email ?? ''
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

  return {
    async currentUser() {
      await ready
      // Sticky until the next sign-in attempt, so a re-mount of the login gate shows the same reason.
      if (callbackError) throw new Error(`登录失败：${callbackError}`)
      const { data, error } = await cloud.auth.getSession()
      if (error) throw new Error(`读取登录状态失败：${error.message}`)
      return data ? toAppUser(data.user) : null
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
      const email = user.email.trim()
      if (email === '') return false
      // Exact match on purpose: a pattern match would let "_" or "%" in an address match other people.
      const result: DbResult = await cloud.database.from('members').select('email').eq('email', email).limit(1)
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
