import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk'
import type { Cloud } from './cloud'
import { MISSING_KEY_HINT, publicConfig } from './config'

export interface CloudOptions {
  endpoint?: string
  publishableKey: string
  oauthRelayBaseUrl: string
  fetch?: typeof globalThis.fetch
}

/**
 * Build an SDK client. This file is the only one in the app that imports the SDK.
 *
 * The three modules below are checked against our minimal types by the compiler, so an SDK
 * upgrade that changes them fails the build. The database module cannot be: its PostgREST
 * generics are too deep for TypeScript to compare ("excessively deep"), so the exact calls the
 * adapter makes are checked at run time against the real SDK in tests/adapters/sdkContract.test.ts.
 */
export function createCloud(options: CloudOptions): Cloud {
  const real = createWorkBuddyCloud(options)
  const llm: Cloud['llm'] = real.llm
  const storage: Cloud['storage'] = real.storage
  const auth: Cloud['auth'] = real.auth
  void [llm, storage, auth]
  return real as unknown as Cloud
}

let shared: Cloud | undefined

/** The page's client, built on first use from config.ts. Throws a readable error while that config is still empty. */
export function getCloud(): Cloud {
  if (shared) return shared
  const missing = (['publishableKey', 'oauthRelayBaseUrl'] as const).filter((key) => publicConfig[key].trim() === '')
  if (missing.length > 0) {
    throw new Error(`WorkBuddy 云服务未配置（缺少：${missing.join('、')}）。${MISSING_KEY_HINT}`)
  }
  shared = createCloud({
    endpoint: publicConfig.endpoint.trim() || undefined,
    publishableKey: publicConfig.publishableKey.trim(),
    oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl.trim(),
  })
  return shared
}
