import { abortError, abortableSleep, isAbortError } from '../../core/abort'

afterEach(() => {
  vi.useRealTimers()
})

describe('isAbortError', () => {
  test('recognises our AbortError', () => {
    expect(isAbortError(abortError())).toBe(true)
  })

  test('recognises a DOMException named AbortError, as fetch throws', () => {
    expect(isAbortError(new DOMException('The operation was aborted', 'AbortError'))).toBe(true)
  })

  test.each([[new Error('boom')], [new TypeError('x')], ['AbortError'], [null], [undefined], [{}], [42]])(
    'rejects %j',
    (value) => {
      expect(isAbortError(value)).toBe(false)
    },
  )
})

describe('abortableSleep', () => {
  test('resolves after the delay', async () => {
    vi.useFakeTimers()
    let done = false
    const p = abortableSleep(1000).then(() => void (done = true))
    await vi.advanceTimersByTimeAsync(999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await p
    expect(done).toBe(true)
  })

  test('resolves at once for a delay of 0 or less', async () => {
    await expect(abortableSleep(0)).resolves.toBeUndefined()
    await expect(abortableSleep(-5)).resolves.toBeUndefined()
  })

  test('rejects with AbortError when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(abortableSleep(1000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('rejects with AbortError as soon as the signal aborts', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const p = abortableSleep(60_000, controller.signal)
    const assertion = expect(p).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(10)
    controller.abort()
    await assertion
  })
})
