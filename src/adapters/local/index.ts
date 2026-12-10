import type { Backend } from '../types'
import { createLocalAuth } from './auth'
import { createLocalMembership } from './membership'
import { createMockLlm } from './mockLlm'
import { createLocalStorage } from './storage'

const DEFAULT_DB_NAME = 'resume-screening'

// VITE_MOCK_LLM_DELAY lets the end-to-end tests turn the simulated model latency off.
function envDelay(): number | undefined {
  const raw = import.meta.env.VITE_MOCK_LLM_DELAY
  if (raw === undefined || raw === '') return undefined
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

export function createLocalBackend(opts: { dbName?: string; llmDelayMs?: number } = {}): Backend {
  return {
    llm: createMockLlm({ delayMs: opts.llmDelayMs ?? envDelay() }),
    storage: createLocalStorage(opts.dbName ?? DEFAULT_DB_NAME),
    auth: createLocalAuth(),
    membership: createLocalMembership(),
    requiresLogin: false,
  }
}
