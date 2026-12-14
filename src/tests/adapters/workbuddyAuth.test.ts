import type { AuthCloud, AuthEvent, CloudSessionLike, DatabaseCloud, DbResult } from '../../adapters/workbuddy/cloud'
import { createWorkBuddyAuth, type Page } from '../../adapters/workbuddy/auth'

const USER = { id: 'u1', email: 'a@x.com', name: 'Alice' }

function fakePage(search = '', pathname = '/', hash = '') {
  const page = {
    location: { search, pathname, hash, assign: vi.fn() },
    history: { replaceState: vi.fn() },
  }
  return page satisfies Page
}

function fakeCloud(opts: { session?: CloudSessionLike | null; callbackError?: string; callbackThrows?: Error; members?: DbResult; signInUrl?: string | null } = {}) {
  let listener: ((event: AuthEvent, session: CloudSessionLike | null) => void) | undefined
  const unsubscribe = vi.fn()
  const order: string[] = []
  const memberQueries: Array<[string, unknown]> = []
  const cloud: AuthCloud & DatabaseCloud = {
    auth: {
      signInWithOAuth: vi.fn(async () =>
        opts.signInUrl === null ? { data: null, error: { message: 'relay down' } } : { data: { url: opts.signInUrl ?? 'https://relay/authorize' }, error: null },
      ),
      handleWorkBuddyCallback: vi.fn(async () => {
        order.push('callback')
        if (opts.callbackThrows) throw opts.callbackThrows
        return opts.callbackError ? { data: null, error: { message: opts.callbackError } } : { data: {}, error: null }
      }),
      getSession: vi.fn(async () => {
        order.push('getSession')
        return { data: opts.session === undefined ? { user: USER } : opts.session, error: null }
      }),
      signOut: vi.fn(async () => ({ data: null, error: null })),
      onAuthStateChange: vi.fn((cb) => {
        listener = cb
        return unsubscribe
      }),
    },
    database: {
      from: () => ({
        select: () => {
          const q = {
            eq: (column: string, value: unknown) => (memberQueries.push([column, value]), q),
            limit: () => q,
            then: (f: (r: DbResult) => unknown, r?: (e: unknown) => unknown) => Promise.resolve(opts.members ?? { data: [{ email: USER.email }], error: null }).then(f, r),
          }
          return q as never
        },
        upsert: () => { throw new Error('unused') },
        update: () => { throw new Error('unused') },
        delete: () => { throw new Error('unused') },
      }),
    },
  }
  return { cloud, emit: (e: AuthEvent, s: CloudSessionLike | null) => listener?.(e, s), unsubscribe, order, memberQueries }
}

describe('currentUser', () => {
  test('maps the session user to an AppUser', async () => {
    const { cloud } = fakeCloud()
    expect(await createWorkBuddyAuth(cloud, fakePage()).currentUser()).toEqual({ id: 'u1', email: 'a@x.com', name: 'Alice' })
  })

  test('no session → null', async () => {
    const { cloud } = fakeCloud({ session: null })
    expect(await createWorkBuddyAuth(cloud, fakePage()).currentUser()).toBeNull()
  })

  test('a user without a name or email still maps: name falls back to email, email to empty', async () => {
    const a = fakeCloud({ session: { user: { id: 'u2', email: 'b@x.com' } } })
    expect(await createWorkBuddyAuth(a.cloud, fakePage()).currentUser()).toEqual({ id: 'u2', email: 'b@x.com', name: 'b@x.com' })
    const b = fakeCloud({ session: { user: { id: 'u3' } } })
    expect(await createWorkBuddyAuth(b.cloud, fakePage()).currentUser()).toEqual({ id: 'u3', email: '', name: '' })
  })

  test('a session-read error is thrown, not treated as "not logged in"', async () => {
    const { cloud } = fakeCloud()
    cloud.auth.getSession = async () => ({ data: null, error: { message: 'storage blocked' } })
    await expect(createWorkBuddyAuth(cloud, fakePage()).currentUser()).rejects.toThrow('storage blocked')
  })
})

describe('login callback', () => {
  test('a normal visit makes no callback call and leaves the URL alone', async () => {
    const { cloud } = fakeCloud()
    const page = fakePage('?share=abc')
    await createWorkBuddyAuth(cloud, page).currentUser()
    expect(cloud.auth.handleWorkBuddyCallback).not.toHaveBeenCalled()
    expect(page.history.replaceState).not.toHaveBeenCalled()
  })

  test('a landing URL is exchanged first, then the session is read, and code/state are removed but other params stay', async () => {
    const { cloud, order } = fakeCloud()
    const page = fakePage('?code=abc&state=xyz&provider=workbuddy&share=keep', '/app', '#top')
    await createWorkBuddyAuth(cloud, page).currentUser()
    expect(cloud.auth.handleWorkBuddyCallback).toHaveBeenCalledWith('?code=abc&state=xyz&provider=workbuddy&share=keep')
    expect(order).toEqual(['callback', 'getSession'])
    expect(page.history.replaceState).toHaveBeenCalledWith(null, '', '/app?share=keep#top')
  })

  test('with only code and state, the URL becomes the bare path', async () => {
    const { cloud } = fakeCloud()
    const page = fakePage('?code=abc&state=xyz', '/')
    await createWorkBuddyAuth(cloud, page).currentUser()
    expect(page.history.replaceState).toHaveBeenCalledWith(null, '', '/')
  })

  test('the exchange runs once even if the session is read several times', async () => {
    const { cloud } = fakeCloud()
    const auth = createWorkBuddyAuth(cloud, fakePage('?code=a&state=b'))
    await auth.currentUser()
    await auth.currentUser()
    expect(cloud.auth.handleWorkBuddyCallback).toHaveBeenCalledTimes(1)
  })

  test('a failed exchange is reported as a login failure and the URL is still cleaned', async () => {
    const { cloud } = fakeCloud({ callbackError: 'access_denied' })
    const page = fakePage('?code=a&state=b')
    await expect(createWorkBuddyAuth(cloud, page).currentUser()).rejects.toThrow(/登录失败.*access_denied/)
    expect(page.history.replaceState).toHaveBeenCalled()
  })

  test('an exception during the exchange is reported the same way', async () => {
    const { cloud } = fakeCloud({ callbackThrows: new Error('network') })
    await expect(createWorkBuddyAuth(cloud, fakePage('?code=a&state=b')).currentUser()).rejects.toThrow(/登录失败.*network/)
  })

  test('a callback that only carries ?error= (the user pressed "deny") is handed to the SDK and its reason shown', async () => {
    const { cloud, order } = fakeCloud({ callbackError: 'oauth provider rejected the request: access_denied' })
    const page = fakePage('?error=access_denied&error_description=user%20denied&keep=1')
    const auth = createWorkBuddyAuth(cloud, page)
    await expect(auth.currentUser()).rejects.toThrow('access_denied')
    expect(order).toEqual(['callback'])
    expect(page.history.replaceState).toHaveBeenCalledWith(null, '', '/?keep=1')
  })

  test('?error and ?error_description are removed from the URL like code and state', async () => {
    const { cloud } = fakeCloud()
    const page = fakePage('?code=c&state=s&provider=workbuddy&error=x&error_description=y&sharecode=7', '/app', '#top')
    await createWorkBuddyAuth(cloud, page).currentUser()
    expect(page.history.replaceState).toHaveBeenCalledWith(null, '', '/app?sharecode=7#top')
  })

  test('signing in again clears an earlier callback failure', async () => {
    const { cloud } = fakeCloud({ callbackError: 'access_denied' })
    const auth = createWorkBuddyAuth(cloud, fakePage('?code=a&state=b'))
    await expect(auth.currentUser()).rejects.toThrow('登录失败')
    await auth.signIn()
    expect(await auth.currentUser()).toMatchObject({ id: 'u1' })
  })
})

describe('signIn and signOut', () => {
  test('signIn asks for a WorkBuddy login and sends this tab to the address it gets', async () => {
    const { cloud } = fakeCloud({ signInUrl: 'https://relay/authorize?x=1' })
    const page = fakePage()
    await createWorkBuddyAuth(cloud, page).signIn()
    expect(cloud.auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'workbuddy' })
    expect(page.location.assign).toHaveBeenCalledWith('https://relay/authorize?x=1')
  })

  test('if no address comes back the error is thrown and the page is not moved', async () => {
    const { cloud } = fakeCloud({ signInUrl: null })
    const page = fakePage()
    await expect(createWorkBuddyAuth(cloud, page).signIn()).rejects.toThrow('relay down')
    expect(page.location.assign).not.toHaveBeenCalled()
  })

  test('signOut calls the SDK', async () => {
    const { cloud } = fakeCloud()
    await createWorkBuddyAuth(cloud, fakePage()).signOut()
    expect(cloud.auth.signOut).toHaveBeenCalledTimes(1)
  })
})

describe('isMember', () => {
  const auth = (opts: Parameters<typeof fakeCloud>[0] = {}) => {
    const f = fakeCloud(opts)
    return { ...f, auth: createWorkBuddyAuth(f.cloud, fakePage()) }
  }

  test('a row for the user id → true, and the lookup is an exact equality on it', async () => {
    const { auth: a, memberQueries } = auth()
    expect(await a.isMember({ id: 'wb:u1', email: '', name: 'A' })).toBe(true)
    expect(memberQueries).toEqual([['user_id', 'wb:u1']])
  })

  test('no row → false', async () => {
    expect(await auth({ members: { data: [], error: null } }).auth.isMember({ id: 'wb:u', email: '', name: '' })).toBe(false)
  })

  test('an empty or blank user id is false without asking the database', async () => {
    const { auth: a, memberQueries } = auth()
    expect(await a.isMember({ id: '', email: 'a@x.com', name: '' })).toBe(false)
    expect(await a.isMember({ id: '   ', email: 'a@x.com', name: '' })).toBe(false)
    expect(memberQueries).toEqual([])
  })

  test('a database error is thrown, so the gate cannot read it as "not a member" or let the user in', async () => {
    const { auth: a } = auth({ members: { data: null, error: { message: 'timeout' } } })
    await expect(a.isMember({ id: 'wb:u', email: '', name: '' })).rejects.toThrow(/无法确认成员身份.*timeout/)
  })

  test('a user id carrying LIKE wildcards is passed as a plain value', async () => {
    const { auth: a, memberQueries } = auth({ members: { data: [], error: null } })
    expect(await a.isMember({ id: 'wb:%', email: '', name: '' })).toBe(false)
    expect(memberQueries).toEqual([['user_id', 'wb:%']])
  })
})

describe('onChange', () => {
  test('forwards sign-in as an AppUser and sign-out as null', async () => {
    const { cloud, emit } = fakeCloud()
    const seen: Array<unknown> = []
    createWorkBuddyAuth(cloud, fakePage()).onChange((u) => seen.push(u))
    emit('SIGNED_IN', { user: USER })
    emit('SIGNED_OUT', null)
    await new Promise((r) => setTimeout(r, 0))
    expect(seen).toEqual([{ id: 'u1', email: 'a@x.com', name: 'Alice' }, null])
  })

  test('returns the SDK unsubscribe, and nothing is delivered after it was called, even an event already on its way', async () => {
    const { cloud, emit, unsubscribe } = fakeCloud()
    const seen: unknown[] = []
    const stop = createWorkBuddyAuth(cloud, fakePage()).onChange((u) => seen.push(u))
    emit('SIGNED_IN', { user: USER }) // delivery is queued behind the login exchange
    stop()
    emit('SIGNED_OUT', null)
    await new Promise((r) => setTimeout(r, 0))
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([])
  })

  test('events wait for a pending login exchange to finish', async () => {
    const f = fakeCloud()
    let release: () => void = () => {}
    f.cloud.auth.handleWorkBuddyCallback = () => new Promise((resolve) => (release = () => resolve({ data: {}, error: null })))
    const seen: unknown[] = []
    createWorkBuddyAuth(f.cloud, fakePage('?code=a&state=b')).onChange((u) => seen.push(u))
    f.emit('SIGNED_IN', { user: USER })
    await new Promise((r) => setTimeout(r, 10))
    expect(seen).toEqual([])
    release()
    await new Promise((r) => setTimeout(r, 10))
    expect(seen).toHaveLength(1)
  })
})
