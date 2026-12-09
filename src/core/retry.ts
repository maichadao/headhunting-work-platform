import { RateLimitError } from '../adapters/types'
import { ValidationError } from './validate'

const MAX_RATE_LIMIT_WAITS = 5

function abortError(): Error {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Run `fn`, retrying a ValidationError up to `retries` more times. A RateLimitError waits for
 * its retryAfterMs and retries without using up a retry, at most 5 times. Any other error,
 * and an aborted signal, stop immediately.
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { retries: number; sleep?: (ms: number) => Promise<void>; signal?: AbortSignal },
): Promise<T> {
  const sleep = opts.sleep ?? ((ms: number) => defaultSleep(ms, opts.signal))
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
