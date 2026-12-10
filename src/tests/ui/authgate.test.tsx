// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { AuthGate, type Session } from '../../components/AuthGate'
import { BackendProvider } from '../../hooks/useBackend'
import type { AppUser, Auth, Backend } from '../../adapters/types'
import { makeBackend } from '../helpers/backend'

const ALICE: AppUser = { id: 'u1', email: 'alice@x.com', name: 'Alice' }
const BOB: AppUser = { id: 'u2', email: 'bob@x.com', name: 'Bob' }

afterEach(() => cleanup())

/** A hand-written Auth. Nothing here touches the SDK. */
function stubAuth(initial: AppUser | null, opts: { isMember?: (u: AppUser) => Promise<boolean> | boolean; currentUser?: () => Promise<AppUser | null> } = {}) {
  let listener: ((user: AppUser | null) => void) | undefined
  const unsubscribe = vi.fn()
  const auth = {
    currentUser: vi.fn(opts.currentUser ?? (async () => initial)),
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    isMember: vi.fn(async (u: AppUser) => (opts.isMember ? opts.isMember(u) : true)),
    onChange: vi.fn((cb: (user: AppUser | null) => void) => {
      listener = cb
      return unsubscribe
    }),
  } satisfies Auth
  return { auth, unsubscribe, emit: (user: AppUser | null) => act(async () => listener?.(user)) }
}

/**
 * The gate no longer draws its own frame: it hands the app a session and the app draws the top
 * bar. This probe is the smallest possible frame — it shows the label and offers the one action,
 * which is exactly the contract the gate promises.
 */
function mount(auth: Auth, requiresLogin = true) {
  const mounts = { count: 0, unmounts: 0, users: [] as AppUser[], sessions: [] as Session[] }
  function Probe({ user, session }: { user: AppUser; session: Session }) {
    useEffect(() => {
      mounts.count++
      return () => void mounts.unmounts++
    }, [])
    mounts.users.push(user)
    mounts.sessions.push(session)
    return (
      <div>
        <p>应用内容 {user.name}</p>
        <span>{session.label}</span>
        {session.error && <p role="alert">{session.error}</p>}
        {session.canSignOut && (
          <button type="button" onClick={() => session.signOut()}>
            退出登录
          </button>
        )}
      </div>
    )
  }
  const backend: Backend = { ...makeBackend(), auth, requiresLogin }
  const view = render(
    <BackendProvider backend={backend}>
      <AuthGate>{(user, session) => <Probe user={user} session={session} />}</AuthGate>
    </BackendProvider>,
  )
  return { mounts, view }
}

const content = () => screen.queryByText(/应用内容/)
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

describe('without login (local backend)', () => {
  test('shows the app at once with the current user and never asks about membership', async () => {
    const { auth } = stubAuth(ALICE)
    mount(auth, false)
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
    expect(auth.isMember).not.toHaveBeenCalled()
    expect(auth.onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull()
  })

  test('if even the local user cannot be read it says so, with a retry, instead of a blank page', async () => {
    const { auth } = stubAuth(null)
    mount(auth, false)
    expect((await screen.findByRole('alert')).textContent).toBe('未登录')
    expect(content()).toBeNull()
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
  })
})

describe('signed out', () => {
  test('shows the login button, not the app; the button starts the WorkBuddy login', async () => {
    const { auth } = stubAuth(null)
    mount(auth)
    const button = await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })
    expect(content()).toBeNull()
    expect(auth.isMember).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  test('while loading it shows the checking text and not the app', async () => {
    let finish: (u: AppUser | null) => void = () => {}
    const { auth } = stubAuth(null, { currentUser: () => new Promise((r) => (finish = r)) })
    mount(auth)
    expect(screen.getByRole('status').textContent).toBe('正在检查登录状态…')
    expect(content()).toBeNull()
    await act(async () => finish(null))
    expect(await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })).toBeTruthy()
  })

  test('after a successful signIn the button stays disabled: the page is on its way to the login site', async () => {
    const { auth } = stubAuth(null)
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '使用 WorkBuddy 登录' }))
    await flush()
    expect((screen.getByRole('button', { name: '使用 WorkBuddy 登录' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '使用 WorkBuddy 登录' }))
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  test('a failed signIn shows why and lets the user try again', async () => {
    const { auth } = stubAuth(null)
    auth.signIn.mockRejectedValueOnce(new Error('relay down'))
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '使用 WorkBuddy 登录' }))
    expect((await screen.findByRole('alert')).textContent).toContain('relay down')
    const again = screen.getByRole('button', { name: '使用 WorkBuddy 登录' }) as HTMLButtonElement
    expect(again.disabled).toBe(false)
    fireEvent.click(again)
    expect(auth.signIn).toHaveBeenCalledTimes(2)
  })

  test('a failure while reading the session is shown as a problem, never as "not signed in" and never as the app', async () => {
    const { auth } = stubAuth(null, {
      currentUser: async () => {
        throw new Error('登录失败：access_denied')
      },
    })
    mount(auth)
    expect((await screen.findByRole('alert')).textContent).toContain('access_denied')
    expect(content()).toBeNull()
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
  })
})

describe('signed in but not a member', () => {
  test('shows 无权限 with the email, not the app', async () => {
    const { auth } = stubAuth(ALICE, { isMember: () => false })
    mount(auth)
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
    expect(screen.getByText('账号 alice@x.com 不在成员名单中，可以提交加入申请，或直接联系管理员')).toBeTruthy()
    expect(content()).toBeNull()
    expect(auth.isMember).toHaveBeenCalledWith(ALICE)
  })

  test('the sign-out button signs out and goes back to the login screen', async () => {
    const { auth } = stubAuth(ALICE, { isMember: () => false })
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    expect(await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })).toBeTruthy()
    expect(auth.signOut).toHaveBeenCalledTimes(1)
  })

  test('an account with no email gets a message that does not print an empty address', async () => {
    const { auth } = stubAuth({ id: 'u3', email: '', name: '' }, { isMember: () => false })
    mount(auth)
    expect(await screen.findByText(/你还不在成员名单中/)).toBeTruthy()
    expect(screen.queryByText(/账号\s+不在/)).toBeNull()
  })

  test('a failing sign-out is reported and the user stays on the screen', async () => {
    const { auth } = stubAuth(ALICE, { isMember: () => false })
    auth.signOut.mockRejectedValueOnce(new Error('offline'))
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    expect((await screen.findByRole('alert')).textContent).toContain('offline')
    expect(screen.getByRole('heading', { name: '无权限' })).toBeTruthy()
  })
})

describe('member', () => {
  test('the app is shown with the user, and the corner shows who is signed in', async () => {
    const { auth } = stubAuth(ALICE)
    const { mounts } = mount(auth)
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
    expect(mounts.users.at(-1)).toEqual(ALICE)
    expect(screen.getByText('Alice')).toBeTruthy()
    expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy()
  })

  test('the app is not mounted before the membership answer arrives', async () => {
    let answer: (v: boolean) => void = () => {}
    const { auth } = stubAuth(ALICE, { isMember: () => new Promise<boolean>((r) => (answer = r)) })
    const { mounts } = mount(auth)
    await flush()
    expect(content()).toBeNull()
    expect(mounts.count).toBe(0)
    await act(async () => answer(true))
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
    expect(mounts.count).toBe(1)
  })

  test('the corner falls back to the email when there is no name', async () => {
    const { auth } = stubAuth({ id: 'u9', email: 'z@x.com', name: '' })
    mount(auth)
    expect(await screen.findByText('z@x.com')).toBeTruthy()
  })

  test('a failing sign-out from the corner is reported and the app stays', async () => {
    const { auth } = stubAuth(ALICE)
    auth.signOut.mockRejectedValueOnce(new Error('offline'))
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    expect((await screen.findByRole('alert')).textContent).toContain('offline')
    expect(screen.getByText('应用内容 Alice')).toBeTruthy()
  })

  test('signing out from the corner removes the app and shows the login screen', async () => {
    const { auth } = stubAuth(ALICE)
    const { mounts } = mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    expect(await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })).toBeTruthy()
    expect(content()).toBeNull()
    expect(mounts.unmounts).toBe(1)
  })
})

describe('membership check fails', () => {
  test('shows 无法确认成员身份 with the reason and never the app; 重试 that now says yes lets the user in', async () => {
    let n = 0
    const { auth } = stubAuth(ALICE, {
      isMember: () => {
        if (n++ === 0) throw new Error('timeout')
        return true
      },
    })
    mount(auth)
    expect(await screen.findByRole('heading', { name: '无法确认成员身份' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('timeout')
    expect(content()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
    expect(auth.isMember).toHaveBeenCalledTimes(2)
  })

  test('a retry that answers "no" shows 无权限, not the app', async () => {
    let n = 0
    const { auth } = stubAuth(ALICE, {
      isMember: () => {
        if (n++ === 0) throw new Error('timeout')
        return false
      },
    })
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
    expect(content()).toBeNull()
  })

  test('a retry that fails again keeps the user out', async () => {
    const { auth } = stubAuth(ALICE, { isMember: () => Promise.reject(new Error('still down')) })
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    await waitFor(() => expect(auth.isMember).toHaveBeenCalledTimes(2))
    expect((await screen.findByRole('alert')).textContent).toContain('still down')
    expect(content()).toBeNull()
  })

  test('the user can sign out from this screen too', async () => {
    const { auth } = stubAuth(ALICE, { isMember: () => Promise.reject(new Error('down')) })
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    expect(await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })).toBeTruthy()
  })
})

describe('changes while the page is open', () => {
  test('a sign-out event takes a member straight back to the login screen and unmounts the app', async () => {
    const { auth, emit } = stubAuth(ALICE)
    const { mounts } = mount(auth)
    await screen.findByText('应用内容 Alice')
    await emit(null)
    expect(await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })).toBeTruthy()
    expect(content()).toBeNull()
    expect(mounts.unmounts).toBe(1)
  })

  test('a sign-in event after the login screen runs the membership check and then shows the app', async () => {
    const { auth, emit } = stubAuth(null)
    mount(auth)
    await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })
    await emit(ALICE)
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
    expect(auth.isMember).toHaveBeenCalledWith(ALICE)
  })

  test('a sign-in event for a non-member shows 无权限', async () => {
    const { auth, emit } = stubAuth(null, { isMember: () => false })
    mount(auth)
    await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })
    await emit(BOB)
    expect(await screen.findByText(/bob@x.com/)).toBeTruthy()
    expect(content()).toBeNull()
  })

  test('a token refresh for the same person does not re-check or remount the app', async () => {
    const { auth, emit } = stubAuth(ALICE)
    const { mounts } = mount(auth)
    await screen.findByText('应用内容 Alice')
    await emit({ ...ALICE })
    await emit({ ...ALICE, name: 'Alice' })
    await flush()
    expect(auth.isMember).toHaveBeenCalledTimes(1)
    expect(mounts.count).toBe(1)
    expect(mounts.unmounts).toBe(0)
  })

  test('the same person signing out and back in is checked again and gets the app back', async () => {
    const { auth, emit } = stubAuth(ALICE)
    const { mounts } = mount(auth)
    await screen.findByText('应用内容 Alice')
    await emit(null)
    await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })
    await emit({ ...ALICE })
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
    expect(auth.isMember).toHaveBeenCalledTimes(2)
    expect(mounts.count).toBe(2)
  })

  test('signing out with the corner button and then signing in as the same person works too', async () => {
    const { auth, emit } = stubAuth(ALICE)
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })
    await emit(ALICE)
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
  })

  test('a different person signing in on this page is checked again', async () => {
    const { auth, emit } = stubAuth(ALICE, { isMember: (u) => u.id === 'u1' })
    mount(auth)
    await screen.findByText('应用内容 Alice')
    await emit(BOB)
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
    expect(content()).toBeNull()
  })

  test('the same id with a changed email is checked again, because membership is by email', async () => {
    const { auth, emit } = stubAuth(ALICE, { isMember: (u) => u.email === 'alice@x.com' })
    mount(auth)
    await screen.findByText('应用内容 Alice')
    await emit({ ...ALICE, email: 'alice@other.com' })
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
  })

  test('a membership answer that arrives after the user signed out is thrown away', async () => {
    let answer: (v: boolean) => void = () => {}
    const { auth, emit } = stubAuth(ALICE, { isMember: () => new Promise<boolean>((r) => (answer = r)) })
    const { mounts } = mount(auth)
    await flush()
    await emit(null)
    await screen.findByRole('button', { name: '使用 WorkBuddy 登录' })
    await act(async () => answer(true))
    await flush()
    expect(content()).toBeNull()
    expect(mounts.count).toBe(0)
    expect(screen.getByRole('button', { name: '使用 WorkBuddy 登录' })).toBeTruthy()
  })

  test('an old answer for one person cannot overwrite the check of the next person', async () => {
    const answers: Array<(v: boolean) => void> = []
    const { auth, emit } = stubAuth(ALICE, { isMember: () => new Promise<boolean>((r) => answers.push(r)) })
    mount(auth)
    await flush()
    await emit(BOB)
    await act(async () => answers[1](false)) // Bob: no
    await act(async () => answers[0](true)) // Alice's slow answer: yes, too late
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
    expect(content()).toBeNull()
  })

  test('a sign-in announced while the first session read is still running is not lost', async () => {
    let finish: (u: AppUser | null) => void = () => {}
    const { auth, emit } = stubAuth(null, { currentUser: () => new Promise((r) => (finish = r)) })
    mount(auth)
    await emit(ALICE)
    await act(async () => finish(null))
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
  })

  test('an event for "nobody" during the first session read does not override a found session', async () => {
    let finish: (u: AppUser | null) => void = () => {}
    const { auth, emit } = stubAuth(null, { currentUser: () => new Promise((r) => (finish = r)) })
    mount(auth)
    await emit(null)
    await act(async () => finish(ALICE))
    expect(await screen.findByText('应用内容 Alice')).toBeTruthy()
  })
})

describe('cleanup', () => {
  test('unmounting calls the unsubscribe that onChange returned, once', async () => {
    const { auth, unsubscribe } = stubAuth(ALICE)
    const { view } = mount(auth)
    await screen.findByText('应用内容 Alice')
    expect(unsubscribe).not.toHaveBeenCalled()
    view.unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  test('events after unmount are ignored', async () => {
    const { auth, emit } = stubAuth(ALICE)
    const { view } = mount(auth)
    await screen.findByText('应用内容 Alice')
    view.unmount()
    await emit(null)
    await emit(BOB)
    expect(auth.isMember).toHaveBeenCalledTimes(1)
  })

  test('retrying re-subscribes without leaking the old subscription', async () => {
    const { auth, unsubscribe } = stubAuth(ALICE, { isMember: () => Promise.reject(new Error('down')) })
    mount(auth)
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    await waitFor(() => expect(auth.onChange).toHaveBeenCalledTimes(2))
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
})
