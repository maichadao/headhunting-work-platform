import { RateLimitError } from '../../adapters/types'
import type { ChatChunk, ChatRequest, LlmCloud, ModelInfo } from '../../adapters/workbuddy/cloud'
import { createWorkBuddyLlm } from '../../adapters/workbuddy/llm'
import { abortError } from '../../core/abort'

/** Stands in for the SDK's CloudOpenAIError: recognised by name and fields, as the adapter does. */
class CloudOpenAIError extends Error {
  constructor(
    message: string,
    public status?: number,
    public retryAfterMs?: number,
  ) {
    super(message)
    this.name = 'CloudOpenAIError'
  }
}

function chunk(content: string | null | undefined): ChatChunk {
  return { choices: [{ delta: { content } }] }
}

function fakeCloud(opts: { models?: ModelInfo[]; chunks?: ChatChunk[]; failWith?: Error; listError?: Error } = {}) {
  const requests: ChatRequest[] = []
  const state = { listCalls: 0 }
  const cloud: LlmCloud = {
    llm: {
      models: {
        list: async () => {
          state.listCalls++
          if (opts.listError) throw opts.listError
          return opts.models ?? [{ id: 'model-a' }]
        },
      },
      chat: {
        completions: {
          create(input) {
            requests.push(input)
            return (async function* () {
              if (opts.failWith) throw opts.failWith
              for (const c of opts.chunks ?? [chunk('{"ok":true}')]) yield c
            })()
          },
        },
      },
    },
  }
  return { cloud, requests, state }
}

describe('createWorkBuddyLlm', () => {
  test('joins the streamed pieces into one string', async () => {
    const { cloud } = fakeCloud({ chunks: [chunk('{"a":'), chunk('1,'), chunk('"b":2}')] })
    expect(await createWorkBuddyLlm(cloud).complete('s', 'u')).toBe('{"a":1,"b":2}')
  })

  test('ignores pieces with no text, a null delta and a chunk with no choices', async () => {
    const { cloud } = fakeCloud({ chunks: [chunk(undefined), chunk(null), { choices: [] }, { choices: [{}] }, chunk('x')] })
    expect(await createWorkBuddyLlm(cloud).complete('s', 'u')).toBe('x')
  })

  test('sends the system prompt first, then the user text, as a stream asking for a JSON object at temperature 0.2', async () => {
    const { cloud, requests } = fakeCloud()
    await createWorkBuddyLlm(cloud).complete('规则', '简历内容')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      messages: [
        { role: 'system', content: '规则' },
        { role: 'user', content: '简历内容' },
      ],
      stream: true,
      response_format: { type: 'json_object' },
      temperature: 0.2,
    })
    expect('max_tokens' in requests[0]).toBe(false)
  })

  test('temperature and max tokens can be set', async () => {
    const { cloud, requests } = fakeCloud()
    await createWorkBuddyLlm(cloud, { temperature: 0, maxTokens: 2000 }).complete('s', 'u')
    expect(requests[0]).toMatchObject({ temperature: 0, max_tokens: 2000 })
  })

  test('the first model that is not disabled is used, and the list is read only once', async () => {
    const { cloud, requests, state } = fakeCloud({ models: [{ id: 'off', disabled: true }, { id: 'also-off', enabled: false }, { id: 'on' }, { id: 'later' }] })
    const llm = createWorkBuddyLlm(cloud)
    await llm.complete('s', 'u')
    await llm.complete('s', 'u')
    expect(requests.map((r) => r.model)).toEqual(['on', 'on'])
    expect(state.listCalls).toBe(1)
  })

  test('two calls that start together share one lookup', async () => {
    const { cloud, state } = fakeCloud()
    const llm = createWorkBuddyLlm(cloud)
    await Promise.all([llm.complete('s', 'u'), llm.complete('s', 'u')])
    expect(state.listCalls).toBe(1)
  })

  test('a configured model id is used and the list is never read', async () => {
    const { cloud, requests, state } = fakeCloud()
    await createWorkBuddyLlm(cloud, { model: ' my-model ' }).complete('s', 'u')
    expect(requests[0].model).toBe('my-model')
    expect(state.listCalls).toBe(0)
  })

  test('a blank configured model falls back to the list', async () => {
    const { cloud, requests } = fakeCloud()
    await createWorkBuddyLlm(cloud, { model: '  ' }).complete('s', 'u')
    expect(requests[0].model).toBe('model-a')
  })

  test.each([[[]], [[{ id: 'x', disabled: true }]]])('no usable model → 没有可用的大模型 (%j)', async (models) => {
    const { cloud, requests } = fakeCloud({ models })
    await expect(createWorkBuddyLlm(cloud).complete('s', 'u')).rejects.toThrow('没有可用的大模型')
    expect(requests).toHaveLength(0)
  })

  test('a failed model lookup is not remembered: the next call looks again', async () => {
    let fail = true
    const { cloud, requests } = fakeCloud()
    const realList = cloud.llm.models.list
    cloud.llm.models.list = async (signal) => {
      if (fail) throw new Error('network')
      return realList(signal)
    }
    const llm = createWorkBuddyLlm(cloud)
    await expect(llm.complete('s', 'u')).rejects.toThrow('network')
    fail = false
    await llm.complete('s', 'u')
    expect(requests).toHaveLength(1)
  })

  test('status 429 becomes a RateLimitError with the wait the server asked for', async () => {
    const { cloud } = fakeCloud({ failWith: new CloudOpenAIError('slow down', 429, 3000) })
    const error = await createWorkBuddyLlm(cloud).complete('s', 'u').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RateLimitError)
    expect((error as RateLimitError).retryAfterMs).toBe(3000)
  })

  test('status 429 without a wait uses the default wait', async () => {
    const { cloud } = fakeCloud({ failWith: new CloudOpenAIError('slow down', 429) })
    const error = (await createWorkBuddyLlm(cloud).complete('s', 'u').catch((e: unknown) => e)) as RateLimitError
    expect(error).toBeInstanceOf(RateLimitError)
    expect(error.retryAfterMs).toBe(2000)
  })

  test('any other error passes through unchanged', async () => {
    const boom = new CloudOpenAIError('server error', 500)
    const { cloud } = fakeCloud({ failWith: boom })
    await expect(createWorkBuddyLlm(cloud).complete('s', 'u')).rejects.toBe(boom)
    const plain = new Error('socket closed')
    const second = fakeCloud({ failWith: plain })
    await expect(createWorkBuddyLlm(second.cloud).complete('s', 'u')).rejects.toBe(plain)
  })

  test('the abort signal is handed to the SDK', async () => {
    const { cloud, requests } = fakeCloud()
    const controller = new AbortController()
    await createWorkBuddyLlm(cloud).complete('s', 'u', { signal: controller.signal })
    expect(requests[0].signal).toBe(controller.signal)
  })

  test('an already aborted signal rejects before any lookup or request', async () => {
    const { cloud, requests, state } = fakeCloud()
    const controller = new AbortController()
    controller.abort()
    await expect(createWorkBuddyLlm(cloud).complete('s', 'u', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(requests).toHaveLength(0)
    expect(state.listCalls).toBe(0)
  })

  test('the SDK ends a stream quietly when aborted; the half reply is not returned as if it were whole', async () => {
    const controller = new AbortController()
    const { cloud } = fakeCloud()
    cloud.llm.chat.completions.create = () =>
      (async function* () {
        yield chunk('{"half":')
        controller.abort()
      })()
    await expect(createWorkBuddyLlm(cloud).complete('s', 'u', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('an AbortError thrown by the SDK is passed on as it is', async () => {
    const { cloud } = fakeCloud({ failWith: abortError() })
    await expect(createWorkBuddyLlm(cloud).complete('s', 'u')).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('a 429 while looking up the model list becomes a RateLimitError carrying the wait time', async () => {
    const { cloud } = fakeCloud({ listError: new CloudOpenAIError('slow down', 429, 1500) })
    await expect(createWorkBuddyLlm(cloud).complete('s', 'u')).rejects.toEqual(new RateLimitError(1500))
  })
})
