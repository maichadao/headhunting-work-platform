import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createLocalBackend } from '../../adapters/local'
import { createMockLlm } from '../../adapters/local/mockLlm'
import type { Backend, LLMClient } from '../../adapters/types'
import type { DimensionKey } from '../../core/types'

let n = 0

/** A local backend on its own fresh IndexedDB, with the mock LLM unless `llm` is given. */
export function makeBackend(llm?: LLMClient): Backend {
  const backend = createLocalBackend({ dbName: `core-db-${++n}-${Math.random().toString(36).slice(2)}`, llmDelayMs: 0 })
  return llm ? { ...backend, llm } : backend
}

/** The dimension keys a scoring prompt asks for (only the part before the <jd> block counts). */
export function requestedDimensions(user: string): DimensionKey[] {
  return [...user.slice(0, user.indexOf('<jd>')).matchAll(/^- (\w+)｜/gm)].map((m) => m[1] as DimensionKey)
}

/** Wrap an LLM and record every prompt it receives. */
export function recordingLlm(inner: LLMClient = createMockLlm({ delayMs: 0 })) {
  const calls: { system: string; user: string }[] = []
  const llm: LLMClient = {
    complete: async (system, user, opts) => {
      calls.push({ system, user })
      return inner.complete(system, user, opts)
    },
  }
  return { llm, calls }
}

/** A valid model reply covering exactly the given dimensions. */
export function validReply(dims: DimensionKey[], over: { name?: string; summary?: string; score?: number } = {}): string {
  return JSON.stringify({
    name: over.name ?? '',
    summary: over.summary ?? '总体评价',
    scores: Object.fromEntries(dims.map((k) => [k, { score: over.score ?? 7, status: 'ok', reason: '理由', evidence: ['使用 Excel 做财务分析'] }])),
  })
}

type Step = string | Error | ((user: string) => string)

/** An LLM that plays the steps in order and repeats the last one forever. */
export function scripted(steps: Step[]) {
  const calls: { system: string; user: string }[] = []
  const llm: LLMClient = {
    complete: async (system, user) => {
      const step = steps[Math.min(calls.length, steps.length - 1)]
      calls.push({ system, user })
      if (step instanceof Error) throw step
      return typeof step === 'function' ? step(user) : step
    },
  }
  return { llm, calls }
}

/** An LLM that answers every request with a valid reply for the dimensions it was asked about. */
export function echoLlm(over: Parameters<typeof validReply>[1] = {}) {
  return scripted([(user) => validReply(requestedDimensions(user), over)])
}

export async function until(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for a condition')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

/** A real File holding the bytes of a fixture, optionally under a different name. */
export function fixtureFile(fixture: string, as: string = fixture): File {
  return new File([readFileSync(join(__dirname, '../fixtures', fixture))], as)
}

/**
 * Under jsdom a stored File is structured-cloned by fake-indexeddb into a plain object, which
 * URL.createObjectURL rejects. A real browser keeps the Blob, so this stub only exists for jsdom
 * tests; the real download link is covered by the end-to-end test (Task 13).
 */
export function withStubbedResumeUrl(backend: Backend, url = 'blob:http://localhost/stub'): Backend {
  backend.storage.resumeUrl = async () => url
  return backend
}
