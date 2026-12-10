/**
 * Public settings of the WorkBuddy cloud services, filled in by WorkBuddy after it enables them.
 * None of these is a secret: the publishable key only names the app, and the server checks the
 * page's Origin. Leave `endpoint` empty to use the page's own origin, which is what the SDK
 * recommends: an address written here goes stale when the app is republished on another domain.
 */
export const publicConfig: { endpoint: string; publishableKey: string; oauthRelayBaseUrl: string } = {
  endpoint: '',
  publishableKey: 'wbpk_EBvu6mi0yopEtAj3lIfTOo_n6ugd1PsdbxSu7NVYw3PEWJBJ0Zb3y05',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
}
