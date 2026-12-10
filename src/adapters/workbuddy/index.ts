import type { Backend } from '../types'
import { createWorkBuddyAuth } from './auth'
import { getCloud } from './client'
import { createWorkBuddyLlm } from './llm'
import { createWorkBuddyMembership } from './membership'
import { createWorkBuddyStorage } from './storage'

/** The backend on WorkBuddy cloud services: login, database, file storage and the platform model. */
export function createWorkBuddyBackend(): Backend {
  const cloud = getCloud()
  return {
    llm: createWorkBuddyLlm(cloud, {
      model: import.meta.env.VITE_LLM_MODEL,
      // Temporary measurement: one row per completion, so call count and usage survive a page reload.
      record: (usage) => {
        void cloud.database
          .from('llm_calls')
          .upsert({
            id: crypto.randomUUID(),
            prompt_tokens: usage.prompt_tokens ?? null,
            completion_tokens: usage.completion_tokens ?? null,
            credit: usage.credit ?? null,
            at: Date.now(),
          })
          .then((result: { error: { message: string } | null }) => {
            if (result.error) console.info('[llm] record failed', result.error.message)
          })
      },
    }),
    storage: createWorkBuddyStorage(cloud),
    auth: createWorkBuddyAuth(cloud),
    membership: createWorkBuddyMembership(cloud),
    requiresLogin: true,
  }
}
