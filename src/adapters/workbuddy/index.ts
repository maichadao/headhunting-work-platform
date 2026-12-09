import type { Backend } from '../types'
import { createWorkBuddyAuth } from './auth'
import { getCloud } from './client'
import { createWorkBuddyLlm } from './llm'
import { createWorkBuddyStorage } from './storage'

/** The backend on WorkBuddy cloud services: login, database, file storage and the platform model. */
export function createWorkBuddyBackend(): Backend {
  const cloud = getCloud()
  return {
    llm: createWorkBuddyLlm(cloud, { model: import.meta.env.VITE_LLM_MODEL }),
    storage: createWorkBuddyStorage(cloud),
    auth: createWorkBuddyAuth(cloud),
    requiresLogin: true,
  }
}
