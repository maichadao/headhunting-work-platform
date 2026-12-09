import { createCloud } from '../../adapters/workbuddy/client'
import { RateLimitError } from '../../adapters/types'
import { createWorkBuddyLlm } from '../../adapters/workbuddy/llm'
import { createWorkBuddyStorage } from '../../adapters/workbuddy/storage'
import { createWorkBuddyAuth } from '../../adapters/workbuddy/auth'

// These tests run the adapter on top of the REAL SDK, with only the network (fetch) replaced.
// The other adapter tests use hand-written stubs, which can only prove the adapter does what we
// think the SDK expects. This file checks what the SDK actually puts on the wire and returns.

interface Seen {
  url: URL
  method: string
  headers: Headers
  body: string | null
}

function network(respond: (seen: Seen) => Response | Promise<Response>) {
  const requests: Seen[] = []
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const seen: Seen = { url: new URL(request.url), method: request.method, headers: request.headers, body: init?.body ? String(init.body) : null }
    requests.push(seen)
    return respond(seen)
  }) as typeof fetch
  const cloud = createCloud({ endpoint: 'https://app.example.test', publishableKey: 'wbpk_test_abc', oauthRelayBaseUrl: 'https://relay.example.test/oauth', fetch: fetchStub })
  return { cloud, requests }
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } })

function sse(events: string[]): Response {
  return new Response(events.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}
const data = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`

describe('the database module', () => {
  test('claimCandidate sends one PATCH on this candidate with the lease filter and asks for the row back', async () => {
    const { cloud, requests } = network(() => json([{ id: 'c1' }]))
    const won = await createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, 700)
    expect(won).toBe(true)
    expect(requests).toHaveLength(1)
    const [req] = requests
    expect(req.method).toBe('PATCH')
    expect(req.url.pathname).toBe('/.cloud/database/rest/candidates')
    expect(req.url.searchParams.get('id')).toBe('eq.c1')
    expect(req.url.searchParams.get('or')).toBe('(scoring_started_at.is.null,scoring_started_at.lt.700)')
    expect(req.url.searchParams.get('select')).toBe('id')
    expect(req.headers.get('prefer')).toContain('return=representation')
    expect(JSON.parse(req.body!)).toEqual({ scoring_by: 'alice', scoring_started_at: 1000 })
  })

  test('saveIfLeased sends one PATCH filtered on id, lease holder and lease time, without the id in the body', async () => {
    const { cloud, requests } = network(() => json([{ id: 'c1' }]))
    const saved = await createWorkBuddyStorage(cloud).saveIfLeased(
      { id: 'c1', jobId: 'j', name: 'n', fileName: 'f.pdf', resumePath: 'p', resumeText: 't', status: 'done', scoredJdVersion: 1, scores: {}, summary: 's', createdAt: 5 },
      'alice',
      1000,
    )
    expect(saved).toBe(true)
    expect(requests).toHaveLength(1)
    const [req] = requests
    expect(req.method).toBe('PATCH')
    expect(req.url.pathname).toBe('/.cloud/database/rest/candidates')
    expect(req.url.searchParams.get('id')).toBe('eq.c1')
    expect(req.url.searchParams.get('scoring_by')).toBe('eq.alice')
    expect(req.url.searchParams.get('scoring_started_at')).toBe('eq.1000')
    expect(req.url.searchParams.get('select')).toBe('id')
    expect(req.headers.get('prefer')).toContain('return=representation')
    const body = JSON.parse(req.body!)
    expect(body).not.toHaveProperty('id')
    expect(body).toMatchObject({ status: 'done', summary: 's', scoring_by: null, scoring_started_at: null })
  })

  test('an update that matched nothing returns an empty list, which means the lease was not won', async () => {
    const { cloud } = network(() => json([]))
    expect(await createWorkBuddyStorage(cloud).claimCandidate('c1', 'alice', 1000, 700)).toBe(false)
  })

  test('a PostgREST error body becomes a thrown Error carrying its message', async () => {
    const { cloud } = network(() => json({ message: 'permission denied for table candidates', code: '42501', details: '', hint: '' }, 403))
    await expect(createWorkBuddyStorage(cloud).listJobs()).rejects.toThrow('permission denied for table candidates')
  })

  test('listJobs reads the jobs table ordered by updated_at descending', async () => {
    const { cloud, requests } = network(() => json([]))
    await createWorkBuddyStorage(cloud).listJobs()
    expect(requests[0].method).toBe('GET')
    expect(requests[0].url.pathname).toBe('/.cloud/database/rest/jobs')
    expect(requests[0].url.searchParams.get('order')).toBe('updated_at.desc')
  })

  test('saveCandidate upserts with a null lease so a stale lease is really cleared', async () => {
    const { cloud, requests } = network(() => new Response(null, { status: 201 }))
    await createWorkBuddyStorage(cloud).saveCandidate({
      id: 'c1', jobId: 'j', name: 'n', fileName: 'f.pdf', resumePath: 'p', resumeText: 't', status: 'done', scoredJdVersion: 1, scores: {}, summary: '', createdAt: 1,
    })
    expect(requests[0].method).toBe('POST')
    expect(requests[0].headers.get('prefer')).toContain('resolution=merge-duplicates')
    const body = JSON.parse(requests[0].body!)
    expect(body).toMatchObject({ id: 'c1', scoring_by: null, scoring_started_at: null, error: null })
  })

  test('the members check is an equality filter on email', async () => {
    const { cloud, requests } = network(() => json([{ email: 'a@x.com' }]))
    const auth = createWorkBuddyAuth(cloud, { location: { search: '', pathname: '/', hash: '', assign() {} }, history: { replaceState() {} } })
    expect(await auth.isMember({ id: 'u', email: 'a@x.com', name: '' })).toBe(true)
    expect(requests[0].url.pathname).toBe('/.cloud/database/rest/members')
    expect(requests[0].url.searchParams.get('email')).toBe('eq.a@x.com')
    expect(requests[0].url.searchParams.get('limit')).toBe('1')
  })
})

describe('the storage module', () => {
  test('sharedPath puts files under shared/<user>/ and keeps the relative part', () => {
    const { cloud } = network(() => json({}))
    const path = createWorkBuddyStorage(cloud).resumePath('user-1', 'job-1', 'cand-1', '林晓雯 简历.pdf')
    expect(path).toBe('shared/user-1/resumes/job-1/cand-1-林晓雯_简历.pdf')
  })

  test('a user id that cannot be a path segment is refused by the SDK before any request', () => {
    const { cloud, requests } = network(() => json({}))
    expect(() => createWorkBuddyStorage(cloud).resumePath('a/b', 'j', 'c', 'f.pdf')).toThrow()
    expect(requests).toHaveLength(0)
  })

  test('resumeUrl asks for a signed address valid for 10 minutes and returns it', async () => {
    const { cloud, requests } = network(() => json({ signedURL: '/signed/x?token=1', signedUrl: 'https://cos.example.test/x?token=1' }))
    const url = await createWorkBuddyStorage(cloud).resumeUrl('shared/u/resumes/j/c-a.pdf')
    expect(url).toContain('https://')
    expect(requests).toHaveLength(1)
    expect(requests[0].method).toBe('POST')
    expect(requests[0].url.pathname).toContain('/.cloud/storage')
    expect(requests[0].body).toContain('600')
  })

  test('uploadResume sends the file once and does not overwrite', async () => {
    const { cloud, requests } = network(() => json({ Id: '1', Key: 'runtime/shared/u/a.pdf' }))
    await createWorkBuddyStorage(cloud).uploadResume('shared/u/resumes/j/c-a.pdf', new File(['x'], 'a.pdf', { type: 'application/pdf' }))
    expect(requests).toHaveLength(1)
    expect(requests[0].method).toBe('POST')
    expect(requests[0].headers.get('x-upsert')).toBe('false')
  })

  test('removing files with an empty list is refused by the SDK (it throws at once), which is why deleteJob skips it', () => {
    const { cloud, requests } = network(() => json({}))
    expect(() => cloud.storage.remove([])).toThrow('at least one')
    expect(requests).toHaveLength(0)
  })
})

describe('the llm module', () => {
  const MODELS = [{ id: 'm-off', name: 'Off', disabled: true, enabled: false }, { id: 'm-on', name: 'On', enabled: true }]

  test('the model list is read from /.cloud/llm/models and the first enabled one is used', async () => {
    const { cloud, requests } = network((seen) =>
      seen.url.pathname.endsWith('/models') ? json({ object: 'list', data: MODELS }) : sse([data({ choices: [{ delta: { content: '{"a":1}' } }] }), 'data: [DONE]\n\n']),
    )
    const reply = await createWorkBuddyLlm(cloud).complete('sys', 'usr')
    expect(reply).toBe('{"a":1}')
    const call = requests.find((r) => r.url.pathname.endsWith('/chat/completions'))!
    const body = JSON.parse(call.body!)
    expect(body).toMatchObject({ model: 'm-on', stream: true, response_format: { type: 'json_object' }, temperature: 0.2 })
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user'])
    expect(body.signal).toBeUndefined() // the abort signal never goes into the request body
  })

  test('streamed pieces are joined', async () => {
    const { cloud } = network(() => sse([data({ choices: [{ delta: { content: 'ab' } }] }), data({ choices: [{ delta: { content: 'cd' } }] }), 'data: [DONE]\n\n']))
    expect(await createWorkBuddyLlm(cloud, { model: 'm' }).complete('s', 'u')).toBe('abcd')
  })

  test('HTTP 429 with Retry-After becomes a RateLimitError that carries the wait in milliseconds', async () => {
    const { cloud } = network(() => json({ error: { message: 'too many requests', type: 'rate_limit_error' } }, 429, { 'retry-after': '3' }))
    const error = await createWorkBuddyLlm(cloud, { model: 'm' }).complete('s', 'u').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RateLimitError)
    expect((error as RateLimitError).retryAfterMs).toBe(3000)
  })

  test('HTTP 500 is thrown as the SDK error, not turned into a rate limit', async () => {
    const { cloud } = network(() => json({ error: { message: 'upstream failed', type: 'server_error' } }, 500))
    const error = await createWorkBuddyLlm(cloud, { model: 'm' }).complete('s', 'u').catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(RateLimitError)
    expect((error as Error).name).toBe('CloudOpenAIError')
    expect((error as Error).message).toContain('upstream failed')
  })

  test('a stream that ends without [DONE] is an error, not a short reply', async () => {
    const { cloud } = network(() => sse([data({ choices: [{ delta: { content: '{"half":' } }] })]))
    await expect(createWorkBuddyLlm(cloud, { model: 'm' }).complete('s', 'u')).rejects.toThrow()
  })

  test('aborting mid-stream rejects with AbortError instead of returning the half reply', async () => {
    const controller = new AbortController()
    const { cloud } = network(() => {
      const encoder = new TextEncoder()
      const body = new ReadableStream({
        start(c) {
          c.enqueue(encoder.encode(data({ choices: [{ delta: { content: '{"half":' } }] })))
          queueMicrotask(() => controller.abort())
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })
    await expect(createWorkBuddyLlm(cloud, { model: 'm' }).complete('s', 'u', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('createCloud', () => {
  test('the SDK refuses a publishable key that does not start with wbpk_', () => {
    expect(() => createCloud({ endpoint: 'https://a.test', publishableKey: 'nope', oauthRelayBaseUrl: 'https://r.test' })).toThrow('wbpk_')
  })
})
