import { RateLimitError } from '../../adapters/types'
import { withRetry } from '../../core/retry'
import { ValidationError } from '../../core/validate'

const recorder = () => {
  const waits: number[] = []
  return { waits, sleep: async (ms: number) => void waits.push(ms) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('withRetry', () => {
  test('retries a ValidationError and succeeds on the third call (retries: 2)', async () => {
    const { sleep } = recorder()
    let calls = 0
    const result = await withRetry(
      async () => {
        calls++
        if (calls < 3) throw new ValidationError('bad json')
        return 'ok'
      },
      { retries: 2, sleep },
    )
    expect(result).toBe('ok')
    expect(calls).toBe(3)
  })

  test('throws the last error after 3 consecutive ValidationErrors', async () => {
    const { sleep } = recorder()
    let calls = 0
    await expect(
      withRetry(
        async () => {
          calls++
          throw new ValidationError(`failure ${calls}`)
        },
        { retries: 2, sleep },
      ),
    ).rejects.toThrow('failure 3')
    expect(calls).toBe(3)
  })

  test('with retries: 0 a ValidationError is thrown straight away', async () => {
    let calls = 0
    await expect(
      withRetry(
        async () => {
          calls++
          throw new ValidationError('bad')
        },
        { retries: 0 },
      ),
    ).rejects.toBeInstanceOf(ValidationError)
    expect(calls).toBe(1)
  })

  test('passes the zero-based attempt number to fn', async () => {
    const { sleep } = recorder()
    const seen: number[] = []
    await withRetry(
      async (attempt) => {
        seen.push(attempt)
        if (attempt < 2) throw new ValidationError('bad')
      },
      { retries: 2, sleep },
    )
    expect(seen).toEqual([0, 1, 2])
  })

  test('waits retryAfterMs on a RateLimitError, and the wait does not use up a retry', async () => {
    const { sleep, waits } = recorder()
    let calls = 0
    const result = await withRetry(
      async () => {
        calls++
        if (calls === 1) throw new RateLimitError(1500)
        return 'ok'
      },
      { retries: 0, sleep },
    )
    expect(result).toBe('ok')
    expect(waits).toEqual([1500])
    expect(calls).toBe(2)
  })

  test('rate-limit waits and validation retries are counted separately', async () => {
    const { sleep, waits } = recorder()
    const script = [new RateLimitError(100), new RateLimitError(200), new ValidationError('a'), new ValidationError('b')]
    let calls = 0
    const result = await withRetry(
      async () => {
        const next = script[calls++]
        if (next) throw next
        return 'ok'
      },
      { retries: 2, sleep },
    )
    expect(result).toBe('ok')
    expect(calls).toBe(5)
    expect(waits).toEqual([100, 200])
  })

  test('gives up with the RateLimitError after 5 waits', async () => {
    const { sleep, waits } = recorder()
    let calls = 0
    await expect(
      withRetry(
        async () => {
          calls++
          throw new RateLimitError(50)
        },
        { retries: 2, sleep },
      ),
    ).rejects.toBeInstanceOf(RateLimitError)
    expect(waits).toEqual([50, 50, 50, 50, 50])
    expect(calls).toBe(6)
  })

  test('a RateLimitError built without an argument waits 2000 ms', async () => {
    expect(new RateLimitError().retryAfterMs).toBe(2000)
    const { sleep, waits } = recorder()
    let calls = 0
    await withRetry(
      async () => {
        if (calls++ === 0) throw new RateLimitError()
      },
      { retries: 0, sleep },
    )
    expect(waits).toEqual([2000])
  })

  test('does not retry other errors', async () => {
    const { sleep } = recorder()
    let calls = 0
    await expect(
      withRetry(
        async () => {
          calls++
          throw new TypeError('boom')
        },
        { retries: 2, sleep },
      ),
    ).rejects.toBeInstanceOf(TypeError)
    expect(calls).toBe(1)
  })

  test('an already aborted signal throws AbortError without calling fn', async () => {
    const controller = new AbortController()
    controller.abort()
    let calls = 0
    await expect(
      withRetry(async () => void calls++, { retries: 2, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toBe(0)
  })

  test('aborting during an attempt stops the next retry', async () => {
    const { sleep } = recorder()
    const controller = new AbortController()
    let calls = 0
    await expect(
      withRetry(
        async () => {
          calls++
          controller.abort()
          throw new ValidationError('bad')
        },
        { retries: 2, sleep, signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toBe(1)
  })

  test('the default sleep really waits retryAfterMs', async () => {
    vi.useFakeTimers()
    let calls = 0
    let done = false
    const p = withRetry(
      async () => {
        if (calls++ === 0) throw new RateLimitError(5000)
        return 'ok'
      },
      { retries: 0 },
    ).then((v) => {
      done = true
      return v
    })
    await vi.advanceTimersByTimeAsync(4999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(p).resolves.toBe('ok')
  })

  test('aborting while the default sleep is waiting rejects with AbortError at once', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    let calls = 0
    const p = withRetry(
      async () => {
        calls++
        throw new RateLimitError(60_000)
      },
      { retries: 0, signal: controller.signal },
    )
    const assertion = expect(p).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    await assertion
    expect(calls).toBe(1)
  })
})
