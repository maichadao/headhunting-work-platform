import { RateLimitError } from '../adapters/types'
import { abortError, abortableSleep } from './abort'
import { ValidationError } from './validate'

const MAX_RATE_LIMIT_WAITS = 5

/**
 * Run `fn`, retrying a ValidationError up to `retries` more times. A RateLimitError waits for
 * its retryAfterMs and retries without using up a retry, at most 5 times. Any other error,
 * and an aborted signal, stop immediately.
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { retries: number; sleep?: (ms: number) => Promise<void>; signal?: AbortSignal },
): Promise<T> {
  const sleep = opts.sleep ?? ((ms: number) => abortableSleep(ms, opts.signal))
  let attempt = 0
  let validationRetries = 0
  let rateLimitWaits = 0
  for (;;) {
    if (opts.signal?.aborted) throw abortError()
    try {
      return await fn(attempt++)
    } catch (error) {
      if (opts.signal?.aborted) throw abortError()
      if (error instanceof RateLimitError && rateLimitWaits < MAX_RATE_LIMIT_WAITS) {
        rateLimitWaits++
        await sleep(error.retryAfterMs)
        continue
      }
      if (error instanceof ValidationError && validationRetries < opts.retries) {
        validationRetries++
        continue
      }
      throw error
    }
  }
}
