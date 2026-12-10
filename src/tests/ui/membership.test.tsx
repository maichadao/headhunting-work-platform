// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../../App'
import { createLocalMembership } from '../../adapters/local/membership'
import type { AppUser, Auth, Backend, JoinRequest, Membership } from '../../adapters/types'
import { AuthGate } from '../../components/AuthGate'
import { MembersPanel } from '../../components/MembersPanel'
import { RequestAccess } from '../../components/RequestAccess'
import { BackendProvider } from '../../hooks/useBackend'
import { makeBackend } from '../helpers/backend'

const STRANGER: AppUser = { id: 'wb:stranger-1', email: '', name: '陌生人' }
const ADMIN: AppUser = { id: 'wb:admin-1', email: '', name: 'Admin' }
// Midday UTC on the 15th: the 15th in every timezone from -11 to +11.
const WHEN = Date.parse('2026-06-15T12:00:00Z')

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'clipboard')
})

const request = (over: Partial<JoinRequest> = {}): JoinRequest => ({
  userId: 'wb:u-1',
  displayName: '张三',
  status: 'pending',
  requestedAt: WHEN,
  decidedAt: null,
  ...over,
})

/** A Membership where every call is a spy; override one to script it. */
function stubMembership(over: Partial<Membership> = {}) {
  const membership = {
    isAdmin: vi.fn(async () => false),
    myJoinRequest: vi.fn(async () => null as JoinRequest | null),
    requestJoin: vi.fn(async (_user: AppUser, displayName: string) => request({ userId: STRANGER.id, displayName })),
    pendingJoinRequests: vi.fn(async () => [] as JoinRequest[]),
    decideJoinRequest: vi.fn(async () => {}),
    ...over,
  } satisfies Membership
  return membership
}

function withBackend(membership: Membership | undefined, ui: React.ReactNode) {
  const backend: Backend = { ...makeBackend(), membership }
  return render(<BackendProvider backend={backend}>{ui}</BackendProvider>)
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

describe('RequestAccess', () => {
  test('shows the person their own id, in a monospace box', async () => {
    withBackend(stubMembership(), <RequestAccess user={STRANGER} />)
    const id = await screen.findByText(STRANGER.id)
    expect(id.tagName).toBe('CODE')
  })

  test('the copy button puts the id on the clipboard and says so', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    withBackend(stubMembership(), <RequestAccess user={STRANGER} />)
    fireEvent.click(await screen.findByRole('button', { name: '复制' }))
    expect(writeText).toHaveBeenCalledWith(STRANGER.id)
    expect(await screen.findByRole('button', { name: '已复制' })).toBeTruthy()
  })

  test('without a clipboard the id is selected and the person is told to copy it by hand', async () => {
    withBackend(stubMembership(), <RequestAccess user={STRANGER} />)
    fireEvent.click(await screen.findByRole('button', { name: '复制' }))
    expect((await screen.findByRole('status')).textContent).toContain('请按 Ctrl/⌘ + C 复制')
    expect(window.getSelection()?.toString()).toBe(STRANGER.id)
  })

  test('a clipboard that refuses (permission denied) falls back the same way', async () => {
    stubClipboard(async () => {
      throw new DOMException('denied', 'NotAllowedError')
    })
    withBackend(stubMembership(), <RequestAccess user={STRANGER} />)
    fireEvent.click(await screen.findByRole('button', { name: '复制' }))
    expect((await screen.findByRole('status')).textContent).toContain('已选中 ID')
    expect(window.getSelection()?.toString()).toBe(STRANGER.id)
  })

  test('the name box starts with the account name, can be changed, and is sent as typed', async () => {
    const membership = stubMembership()
    withBackend(membership, <RequestAccess user={STRANGER} />)
    const box = (await screen.findByLabelText(/姓名/)) as HTMLInputElement
    expect(box.value).toBe('陌生人')
    fireEvent.change(box, { target: { value: '李四' } })
    fireEvent.click(screen.getByRole('button', { name: '申请加入' }))
    await screen.findByText('已提交，等待管理员审批')
    expect(membership.requestJoin).toHaveBeenCalledWith(STRANGER, '李四')
  })

  test('an empty name is allowed', async () => {
    const membership = stubMembership()
    withBackend(membership, <RequestAccess user={{ ...STRANGER, name: '' }} />)
    fireEvent.click(await screen.findByRole('button', { name: '申请加入' }))
    await screen.findByText('已提交，等待管理员审批')
    expect(membership.requestJoin).toHaveBeenCalledWith({ ...STRANGER, name: '' }, '')
  })

  test('after submitting it shows the time and the form is gone, so it cannot be sent twice', async () => {
    withBackend(stubMembership({ requestJoin: vi.fn(async () => request({ userId: STRANGER.id })) }), <RequestAccess user={STRANGER} />)
    fireEvent.click(await screen.findByRole('button', { name: '申请加入' }))
    const state = await screen.findByText('已提交，等待管理员审批')
    expect(state.closest('p')?.textContent).toMatch(/2026\/6\/15/)
    expect(screen.queryByRole('button', { name: '申请加入' })).toBeNull()
  })

  test('the button is disabled while submitting and a second click does not ask again', async () => {
    let answer: (r: JoinRequest) => void = () => {}
    const membership = stubMembership({ requestJoin: vi.fn(() => new Promise<JoinRequest>((resolve) => (answer = resolve))) })
    withBackend(membership, <RequestAccess user={STRANGER} />)
    const button = (await screen.findByRole('button', { name: '申请加入' })) as HTMLButtonElement
    fireEvent.click(button)
    fireEvent.click(button)
    expect(button.disabled).toBe(true)
    expect(membership.requestJoin).toHaveBeenCalledTimes(1)
    await act(async () => answer(request({ userId: STRANGER.id })))
    expect(await screen.findByText('已提交，等待管理员审批')).toBeTruthy()
  })

  test('Enter in the name box submits too', async () => {
    const membership = stubMembership()
    withBackend(membership, <RequestAccess user={STRANGER} />)
    const box = await screen.findByLabelText(/姓名/)
    fireEvent.submit(box.closest('form') as HTMLFormElement)
    await screen.findByText('已提交，等待管理员审批')
    expect(membership.requestJoin).toHaveBeenCalledTimes(1)
  })

  test('a failed submit says why, keeps the form, and allows another try', async () => {
    const requestJoin = vi
      .fn<Membership['requestJoin']>()
      .mockRejectedValueOnce(new Error('无法提交加入申请：offline'))
      .mockResolvedValueOnce(request({ userId: STRANGER.id }))
    const membership = stubMembership({ requestJoin })
    withBackend(membership, <RequestAccess user={STRANGER} />)
    fireEvent.click(await screen.findByRole('button', { name: '申请加入' }))
    expect((await screen.findByRole('alert')).textContent).toContain('offline')
    const retry = screen.getByRole('button', { name: '申请加入' }) as HTMLButtonElement
    expect(retry.disabled).toBe(false)
    fireEvent.click(retry)
    expect(await screen.findByText('已提交，等待管理员审批')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(requestJoin).toHaveBeenCalledTimes(2)
  })

  test.each([
    ['pending', '已提交，等待管理员审批'],
    ['rejected', '申请已被拒绝，请联系管理员'],
    ['approved', '已通过，请刷新页面'],
  ] as const)('an earlier %s request is shown on entry, without the form', async (status, text) => {
    withBackend(stubMembership({ myJoinRequest: vi.fn(async () => request({ userId: STRANGER.id, status })) }), <RequestAccess user={STRANGER} />)
    expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '申请加入' })).toBeNull()
    expect(screen.getByText(STRANGER.id)).toBeTruthy()
  })

  test('the pending state shows when it was asked', async () => {
    withBackend(stubMembership({ myJoinRequest: vi.fn(async () => request({ userId: STRANGER.id })) }), <RequestAccess user={STRANGER} />)
    const state = await screen.findByText('已提交，等待管理员审批')
    expect(state.closest('p')?.textContent).toMatch(/2026\/6\/15/)
  })

  test('nothing about the form shows until the earlier request has been looked up', async () => {
    let answer: (r: JoinRequest | null) => void = () => {}
    withBackend(stubMembership({ myJoinRequest: vi.fn(() => new Promise<JoinRequest | null>((resolve) => (answer = resolve))) }), <RequestAccess user={STRANGER} />)
    expect((await screen.findByRole('status')).textContent).toContain('正在查询')
    expect(screen.queryByRole('button', { name: '申请加入' })).toBeNull()
    await act(async () => answer(null))
    expect(await screen.findByRole('button', { name: '申请加入' })).toBeTruthy()
  })

  test('if the lookup fails it says so and still lets the person apply (the insert is idempotent)', async () => {
    withBackend(stubMembership({ myJoinRequest: vi.fn().mockRejectedValue(new Error('无法读取加入申请：timeout')) }), <RequestAccess user={STRANGER} />)
    expect((await screen.findByRole('alert')).textContent).toContain('timeout')
    expect(screen.getByRole('button', { name: '申请加入' })).toBeTruthy()
  })

  test('an account with no id cannot apply, and nothing is sent', async () => {
    const membership = stubMembership()
    withBackend(membership, <RequestAccess user={{ id: '  ', email: '', name: '' }} />)
    expect((await screen.findByRole('alert')).textContent).toContain('没有可用的用户标识')
    expect(screen.queryByRole('button', { name: '申请加入' })).toBeNull()
    expect(membership.myJoinRequest).not.toHaveBeenCalled()
    expect(membership.requestJoin).not.toHaveBeenCalled()
  })

  test('a lookup that answers after the person is gone changes nothing and does not throw', async () => {
    let answer: (r: JoinRequest | null) => void = () => {}
    const view = withBackend(stubMembership({ myJoinRequest: vi.fn(() => new Promise<JoinRequest | null>((resolve) => (answer = resolve))) }), <RequestAccess user={STRANGER} />)
    await screen.findByRole('status')
    view.unmount()
    await act(async () => answer(request({ userId: STRANGER.id })))
    expect(document.body.textContent).toBe('')
  })

  test('another account on the same screen gets its own form at once, not the previous account’s answer or typing', async () => {
    const OTHER: AppUser = { id: 'wb:other', email: '', name: '另一个人' }
    let answerOther: (r: JoinRequest | null) => void = () => {}
    const membership = stubMembership({
      myJoinRequest: vi.fn((u: AppUser) => (u.id === STRANGER.id ? Promise.resolve(request({ userId: u.id })) : new Promise<JoinRequest | null>((resolve) => (answerOther = resolve)))),
    })
    const backend: Backend = { ...makeBackend(), membership }
    const view = render(
      <BackendProvider backend={backend}>
        <RequestAccess user={STRANGER} />
      </BackendProvider>,
    )
    await screen.findByText('已提交，等待管理员审批')
    view.rerender(
      <BackendProvider backend={backend}>
        <RequestAccess user={OTHER} />
      </BackendProvider>,
    )
    // Before the new lookup answers, nothing of the first account may show.
    expect(screen.queryByText('已提交，等待管理员审批')).toBeNull()
    expect(screen.queryByText(STRANGER.id)).toBeNull()
    expect(screen.getByText('wb:other')).toBeTruthy()
    await act(async () => answerOther(null))
    expect(((await screen.findByLabelText(/姓名/)) as HTMLInputElement).value).toBe('另一个人')
  })

  test('two submits in the same tick (Enter plus a click) ask once', async () => {
    const membership = stubMembership()
    withBackend(membership, <RequestAccess user={STRANGER} />)
    const form = (await screen.findByLabelText(/姓名/)).closest('form') as HTMLFormElement
    act(() => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    await screen.findByText('已提交，等待管理员审批')
    expect(membership.requestJoin).toHaveBeenCalledTimes(1)
  })

  test('a slow lookup that answers after a newer one does not overwrite it', async () => {
    const answers: Array<(r: JoinRequest | null) => void> = []
    const membership = stubMembership({ myJoinRequest: vi.fn(() => new Promise<JoinRequest | null>((resolve) => answers.push(resolve))) })
    const backend: Backend = { ...makeBackend(), membership }
    const view = render(
      <BackendProvider backend={backend}>
        <RequestAccess user={STRANGER} />
      </BackendProvider>,
    )
    await waitFor(() => expect(answers).toHaveLength(1))
    // The same person, a fresh user object: the lookup starts over.
    view.rerender(
      <BackendProvider backend={backend}>
        <RequestAccess user={{ ...STRANGER }} />
      </BackendProvider>,
    )
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(async () => answers[1](request({ userId: STRANGER.id, status: 'rejected' })))
    await screen.findByText('申请已被拒绝，请联系管理员')
    await act(async () => answers[0](request({ userId: STRANGER.id, status: 'pending' })))
    expect(screen.getByText('申请已被拒绝，请联系管理员')).toBeTruthy()
    expect(screen.queryByText('已提交，等待管理员审批')).toBeNull()
  })

  test('a backend without the member workflow renders nothing', () => {
    const { container } = withBackend(undefined, <RequestAccess user={STRANGER} />)
    expect(container.textContent).toBe('')
  })
})

describe('on the 无权限 screen', () => {
  function denied(membership: Membership | undefined) {
    const signOut = vi.fn(async () => {})
    const auth: Auth = {
      currentUser: async () => STRANGER,
      signIn: async () => {},
      signOut,
      isMember: async () => false,
      onChange: () => () => {},
    }
    const backend: Backend = { ...makeBackend(), requiresLogin: true, auth, membership }
    render(
      <BackendProvider backend={backend}>
        <AuthGate>{() => <p>应用内容</p>}</AuthGate>
      </BackendProvider>,
    )
    return { signOut }
  }

  test('the denied page offers the id and the form, and keeps 退出登录', async () => {
    const { signOut } = denied(stubMembership())
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
    expect(await screen.findByText(STRANGER.id)).toBeTruthy()
    expect(screen.getByRole('button', { name: '申请加入' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('应用内容')).toBeNull()
  })

  test('with no member workflow the denied page is exactly what it was', async () => {
    denied(undefined)
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '申请加入' })).toBeNull()
    expect(screen.queryByText(STRANGER.id)).toBeNull()
    expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy()
  })
})

describe('MembersPanel', () => {
  const A = request({ userId: 'wb:a', displayName: '张三' })
  const B = request({ userId: 'wb:b', displayName: '   ', requestedAt: WHEN + 3_600_000 })

  const rows = () => screen.getAllByRole('listitem')

  test('lists each waiting request with name, id and when it was asked', async () => {
    withBackend(stubMembership({ pendingJoinRequests: vi.fn(async () => [A, B]) }), <MembersPanel user={ADMIN} />)
    await screen.findByText('张三')
    expect(rows()).toHaveLength(2)
    const first = within(rows()[0])
    expect(first.getByText('wb:a').tagName).toBe('CODE')
    expect(first.getByText(/申请于.*2026\/6\/15/)).toBeTruthy()
    expect(first.getByRole('button', { name: '复制' })).toBeTruthy()
    expect(first.getByRole('button', { name: '通过' })).toBeTruthy()
    expect(first.getByRole('button', { name: '拒绝' })).toBeTruthy()
  })

  test('a request without a name still shows a row, marked as unnamed', async () => {
    withBackend(stubMembership({ pendingJoinRequests: vi.fn(async () => [B]) }), <MembersPanel user={ADMIN} />)
    expect(await screen.findByText('（未填写姓名）')).toBeTruthy()
    expect(screen.getByText('wb:b')).toBeTruthy()
  })

  test('copying an id from a row copies that row’s id', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    withBackend(stubMembership({ pendingJoinRequests: vi.fn(async () => [A, B]) }), <MembersPanel user={ADMIN} />)
    await screen.findByText('张三')
    fireEvent.click(within(rows()[1]).getByRole('button', { name: '复制' }))
    expect(writeText).toHaveBeenCalledWith('wb:b')
  })

  test('says in one sentence when nobody is waiting', async () => {
    withBackend(stubMembership(), <MembersPanel user={ADMIN} />)
    expect(await screen.findByText('目前没有待审批的申请。')).toBeTruthy()
    expect(screen.queryByRole('listitem')).toBeNull()
  })

  test('approving sends the decision for that person and removes only that row', async () => {
    const membership = stubMembership({ pendingJoinRequests: vi.fn(async () => [A, B]) })
    withBackend(membership, <MembersPanel user={ADMIN} />)
    await screen.findByText('张三')
    fireEvent.click(within(rows()[0]).getByRole('button', { name: '通过' }))
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(membership.decideJoinRequest).toHaveBeenCalledWith(ADMIN, 'wb:a', 'approved')
    expect(screen.queryByText('张三')).toBeNull()
    expect(screen.getByText('wb:b')).toBeTruthy()
  })

  test('rejecting sends the rejection and removes the row; the last one leaves the empty sentence', async () => {
    const membership = stubMembership({ pendingJoinRequests: vi.fn(async () => [A]) })
    withBackend(membership, <MembersPanel user={ADMIN} />)
    fireEvent.click(await screen.findByRole('button', { name: '拒绝' }))
    expect(await screen.findByText('目前没有待审批的申请。')).toBeTruthy()
    expect(membership.decideJoinRequest).toHaveBeenCalledWith(ADMIN, 'wb:a', 'rejected')
  })

  test('a failed decision keeps the row, shows the reason, and the buttons work again', async () => {
    const membership = stubMembership({
      pendingJoinRequests: vi.fn(async () => [A]),
      decideJoinRequest: vi.fn().mockRejectedValueOnce(new Error('无法写入成员名单：policy')),
    })
    withBackend(membership, <MembersPanel user={ADMIN} />)
    fireEvent.click(await screen.findByRole('button', { name: '通过' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('通过失败')
    expect(alert.textContent).toContain('policy')
    expect(rows()).toHaveLength(1)
    const again = screen.getByRole('button', { name: '通过' }) as HTMLButtonElement
    expect(again.disabled).toBe(false)
    fireEvent.click(again)
    expect(await screen.findByText('目前没有待审批的申请。')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('while a decision is in flight both buttons of that row are disabled and a second click does nothing', async () => {
    let finish: () => void = () => {}
    const membership = stubMembership({
      pendingJoinRequests: vi.fn(async () => [A]),
      decideJoinRequest: vi.fn(() => new Promise<void>((resolve) => (finish = resolve))),
    })
    withBackend(membership, <MembersPanel user={ADMIN} />)
    const approve = (await screen.findByRole('button', { name: '通过' })) as HTMLButtonElement
    fireEvent.click(approve)
    fireEvent.click(approve)
    expect(approve.disabled).toBe(true)
    expect((screen.getByRole('button', { name: '拒绝' }) as HTMLButtonElement).disabled).toBe(true)
    expect(membership.decideJoinRequest).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    expect(await screen.findByText('目前没有待审批的申请。')).toBeTruthy()
  })

  test('two clicks in the same tick decide once', async () => {
    const membership = stubMembership({ pendingJoinRequests: vi.fn(async () => [A]) })
    withBackend(membership, <MembersPanel user={ADMIN} />)
    const approve = await screen.findByRole('button', { name: '通过' })
    act(() => {
      fireEvent.click(approve)
      fireEvent.click(approve)
    })
    await screen.findByText('目前没有待审批的申请。')
    expect(membership.decideJoinRequest).toHaveBeenCalledTimes(1)
  })

  test('a slow list that answers after a newer read does not bring back a request already gone', async () => {
    const answers: Array<(r: JoinRequest[]) => void> = []
    const membership = stubMembership({ pendingJoinRequests: vi.fn(() => new Promise<JoinRequest[]>((resolve) => answers.push(resolve))) })
    const backend: Backend = { ...makeBackend(), membership }
    const view = render(
      <BackendProvider backend={backend}>
        <MembersPanel user={ADMIN} />
      </BackendProvider>,
    )
    await waitFor(() => expect(answers).toHaveLength(1))
    view.rerender(
      <BackendProvider backend={backend}>
        <MembersPanel user={{ ...ADMIN }} />
      </BackendProvider>,
    )
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(async () => answers[1]([]))
    await screen.findByText('目前没有待审批的申请。')
    await act(async () => answers[0]([A]))
    expect(screen.queryByText('张三')).toBeNull()
    expect(screen.getByText('目前没有待审批的申请。')).toBeTruthy()
  })

  test('a failure on one row does not touch the other rows', async () => {
    const membership = stubMembership({
      pendingJoinRequests: vi.fn(async () => [A, B]),
      decideJoinRequest: vi.fn().mockRejectedValueOnce(new Error('boom')),
    })
    withBackend(membership, <MembersPanel user={ADMIN} />)
    await screen.findByText('张三')
    fireEvent.click(within(rows()[0]).getByRole('button', { name: '拒绝' }))
    await screen.findByRole('alert')
    expect(within(rows()[0]).getByRole('alert')).toBeTruthy()
    expect(within(rows()[1]).queryByRole('alert')).toBeNull()
  })

  test('a failed load says why and does not claim that nobody is waiting', async () => {
    withBackend(stubMembership({ pendingJoinRequests: vi.fn().mockRejectedValue(new Error('无法读取加入申请：offline')) }), <MembersPanel user={ADMIN} />)
    expect((await screen.findByRole('alert')).textContent).toContain('offline')
    expect(screen.queryByText('目前没有待审批的申请。')).toBeNull()
  })

  test('刷新 reads the list again and picks up a new request', async () => {
    const pending = vi.fn<Membership['pendingJoinRequests']>().mockResolvedValueOnce([]).mockResolvedValueOnce([A])
    withBackend(stubMembership({ pendingJoinRequests: pending }), <MembersPanel user={ADMIN} />)
    await screen.findByText('目前没有待审批的申请。')
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(await screen.findByText('张三')).toBeTruthy()
    expect(pending).toHaveBeenCalledTimes(2)
  })

  test('a reload that fails keeps the rows already on screen and says why', async () => {
    const pending = vi.fn<Membership['pendingJoinRequests']>().mockResolvedValueOnce([A]).mockRejectedValueOnce(new Error('flaky'))
    withBackend(stubMembership({ pendingJoinRequests: pending }), <MembersPanel user={ADMIN} />)
    await screen.findByText('张三')
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect((await screen.findByRole('alert')).textContent).toContain('flaky')
    expect(screen.getByText('张三')).toBeTruthy()
  })

  test('a backend without the member workflow renders nothing', () => {
    const { container } = withBackend(undefined, <MembersPanel user={ADMIN} />)
    expect(container.textContent).toBe('')
  })
})

describe('the member queue inside the account panel', () => {
  const account = () => screen.queryByRole('button', { name: /账户/ })
  const queue = () => screen.queryByRole('region', { name: '成员管理' })
  const openAccount = async () => fireEvent.click(await screen.findByRole('button', { name: /账户/ }))
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })

  function app(membership: Membership | undefined) {
    const backend: Backend = { ...makeBackend(), membership }
    return render(<App backend={backend} />)
  }

  test('an admin opens the account panel and finds the queue behind it, with the app still there', async () => {
    app(stubMembership({ isAdmin: vi.fn(async () => true) }))
    await openAccount()
    expect(await screen.findByText('目前没有待审批的申请。')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '简历筛选', level: 1 })).toBeTruthy()
    expect(screen.getByRole('button', { name: '+ 新建岗位' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭账户面板' }))
    expect(screen.queryByText('目前没有待审批的申请。')).toBeNull()
    expect(queue()).toBeNull()
  })

  test('a non-admin gets the panel but no queue in it, and nothing is fetched', async () => {
    const membership = stubMembership({ isAdmin: vi.fn(async () => false) })
    app(membership)
    await screen.findByRole('heading', { name: '简历筛选' })
    await openAccount()
    await settle()
    expect(membership.isAdmin).toHaveBeenCalledTimes(1)
    expect(queue()).toBeNull()
    expect(screen.queryByText(/待审/)).toBeNull()
    expect(membership.pendingJoinRequests).not.toHaveBeenCalled()
  })

  test('if finding out fails the queue stays out of the panel', async () => {
    const membership = stubMembership({ isAdmin: vi.fn().mockRejectedValue(new Error('down')) })
    app(membership)
    await screen.findByRole('heading', { name: '简历筛选' })
    await openAccount()
    await settle()
    expect(queue()).toBeNull()
  })

  test('until the answer arrives there is no queue, then it appears', async () => {
    let answer: (v: boolean) => void = () => {}
    const isAdmin = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
    app(stubMembership({ isAdmin }))
    await screen.findByRole('heading', { name: '简历筛选' })
    await waitFor(() => expect(isAdmin).toHaveBeenCalled()) // the effect runs after the first paint
    await openAccount()
    expect(queue()).toBeNull()
    await act(async () => answer(true))
    expect(await screen.findByRole('region', { name: '成员管理' })).toBeTruthy()
  })

  test('a backend without the member workflow shows no queue and never asks', async () => {
    app(undefined)
    await screen.findByRole('heading', { name: '简历筛选' })
    await openAccount()
    await settle()
    expect(queue()).toBeNull()
  })

  test('the admin is asked once, not on every render', async () => {
    const membership = stubMembership({ isAdmin: vi.fn(async () => true) })
    app(membership)
    await openAccount()
    await screen.findByText('目前没有待审批的申请。')
    fireEvent.click(screen.getByRole('button', { name: '+ 新建岗位' }))
    await settle()
    expect(membership.isAdmin).toHaveBeenCalledTimes(1)
  })

  test('on the local backend the whole loop works: a stranger asks, the admin approves', async () => {
    const membership = createLocalMembership()
    await membership.requestJoin(STRANGER, '陌生人')
    app(membership)
    await openAccount()
    expect(await screen.findByText('陌生人')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '通过' }))
    expect(await screen.findByText('目前没有待审批的申请。')).toBeTruthy()
    expect((await membership.myJoinRequest(STRANGER))?.status).toBe('approved')
  })
})
