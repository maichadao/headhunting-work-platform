import { abortError } from '../../core/abort'
import { RateLimitError, type LLMClient } from '../types'
import type { LlmCloud } from './cloud'

export interface WorkBuddyLlmOptions {
  /** Model id. When empty the first enabled model of the platform's model list is used. */
  model?: string
  temperature?: number
  maxTokens?: number
  /** Measurement hook (temporary): receives the platform usage payload of each completion. */
  record?: (usage: { prompt_tokens?: number; completion_tokens?: number; credit?: number }) => void
}

const DEFAULT_TEMPERATURE = 0.2

/** The SDK's CloudOpenAIError, recognised by shape so this file does not import the SDK. */
function isCloudOpenAIError(error: unknown): error is Error & { status?: number; retryAfterMs?: number } {
  return error instanceof Error && error.name === 'CloudOpenAIError'
}

/** A 429 from the platform becomes a RateLimitError so the caller waits; anything else is returned as it is. */
function asRateLimit(error: unknown): unknown {
  return isCloudOpenAIError(error) && error.status === 429 ? new RateLimitError(error.retryAfterMs) : error
}

/**
 * LLMClient on the WorkBuddy platform model. The platform only streams, so the reply is the
 * concatenation of the streamed text. A 429 becomes a RateLimitError so the caller can wait.
 */
export function createWorkBuddyLlm(cloud: LlmCloud, opts: WorkBuddyLlmOptions = {}): LLMClient {
  let modelId: Promise<string> | undefined

  // Looked up once and shared by calls that overlap; a failed lookup is not cached. The lookup
  // belongs to whoever started it, so it is not cancelled by a later caller's signal.
  function model(): Promise<string> {
    modelId ??= (async () => {
      const wanted = opts.model?.trim()
      if (wanted) return wanted
      const models = await cloud.llm.models.list()
      const usable = models.find((m) => m.disabled !== true && m.enabled !== false)
      if (!usable) throw new Error('没有可用的大模型')
      return usable.id
    })().catch((error: unknown) => {
      modelId = undefined
      throw error
    })
    return modelId
  }

  return {
    async complete(system, user, options) {
      const signal = options?.signal
      if (signal?.aborted) throw abortError()
      let id: string
      try {
        id = await model()
      } catch (error) {
        throw asRateLimit(error)
      }
      if (signal?.aborted) throw abortError()
      let text = ''
      try {
        console.info('[llm] call')
        const stream = cloud.llm.chat.completions.create({
          model: id,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          stream: true,
          response_format: { type: 'json_object' },
          temperature: opts.temperature ?? DEFAULT_TEMPERATURE,
          ...(opts.maxTokens === undefined ? {} : { max_tokens: opts.maxTokens }),
          stream_options: { include_usage: true },
          signal,
        })
        for await (const chunk of stream) {
          if (chunk.usage) {
            console.info('[llm] usage', chunk.usage)
            opts.record?.(chunk.usage)
          }
          text += chunk.choices?.[0]?.delta?.content ?? ''
        }
      } catch (error) {
        throw asRateLimit(error)
      }
      // On abort the SDK ends the stream quietly instead of throwing. What we hold is then a
      // cut-off reply, and it must not be mistaken for a finished one.
      if (signal?.aborted) throw abortError()
      return text
    },
  }
}
