/**
 * Public settings of the WorkBuddy cloud services: which app this page is, and where its API
 * lives. None of these is a secret — the publishable key only names the app, and the server
 * checks the page's Origin — but the key belongs to one deployment, so it is not committed here.
 *
 * HOW TO FILL THIS IN (read this whole block when starting from a fresh clone):
 *
 *   1. Enable the cloud services for your own copy in WorkBuddy: database, file storage, login
 *      and the platform model. WorkBuddy hands you a publishable key that looks like
 *          wbpk_<application id>_<32 random characters>
 *   2. Put it in `src/.env.local`, which git ignores, instead of editing this file:
 *          VITE_WB_PUBLISHABLE_KEY=wbpk_your_application_id_your_random_characters
 *      Editing this file also works, but whatever you type here is committed: the next person
 *      inherits your app identity, and the value stays in history for good.
 *   3. `VITE_WB_ENDPOINT` stays unset in normal use. Empty means "use the page's own origin",
 *      which is what the SDK recommends — a hard-coded domain goes stale as soon as the app is
 *      republished on another host.
 *   4. `VITE_WB_OAUTH_RELAY` has a working default; override it only if the login relay moves.
 *
 * With the key missing the app refuses to start and names the empty setting (see `createClient`)
 * instead of silently running without a backend.
 *
 * These values are read at build time: Vite inlines `import.meta.env.VITE_*` into the bundle, so
 * after changing `.env.local` restart the dev server or rebuild.
 */
const env = import.meta.env as unknown as Record<string, string | undefined>

/** Shown by `createClient` when the key is empty, so the fix is obvious from the error itself. */
export const MISSING_KEY_HINT =
  '缺少 publishableKey：在 src/.env.local 里写 VITE_WB_PUBLISHABLE_KEY=（WorkBuddy 启用云服务后给出的 wbpk_ 开头的应用标识）'

export const publicConfig: { endpoint: string; publishableKey: string; oauthRelayBaseUrl: string } = {
  endpoint: (env.VITE_WB_ENDPOINT ?? '').trim(),
  publishableKey: (env.VITE_WB_PUBLISHABLE_KEY ?? '').trim(),
  oauthRelayBaseUrl: (env.VITE_WB_OAUTH_RELAY ?? 'https://www.workbuddy.cn/v2/as/genie-baas/oauth').trim(),
}
