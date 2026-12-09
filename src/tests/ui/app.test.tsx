// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { render, screen, waitFor } from '@testing-library/react'
import App from '../../App'
import { makeBackend } from '../helpers/backend'

test('a fresh install shows the title and asks for a first job', async () => {
  render(<App backend={makeBackend()} />)
  expect(await screen.findByRole('heading', { name: '简历智能筛选' })).toBeTruthy()
  await waitFor(() => expect(screen.getByText(/还没有岗位/)).toBeTruthy())
  expect(screen.getByRole('button', { name: '+ 新建岗位' })).toBeTruthy()
})

test('a backend that cannot list jobs shows the error instead of an empty app', async () => {
  const backend = makeBackend()
  backend.storage.listJobs = async () => {
    throw new Error('db blocked')
  }
  render(<App backend={backend} />)
  expect((await screen.findByRole('alert')).textContent).toContain('db blocked')
})

describe('the login gate in front of the real app', () => {
  const ALICE = { id: 'u1', email: 'alice@x.com', name: 'Alice' }

  function guarded(isMember: () => Promise<boolean>) {
    const backend = makeBackend()
    const reads: string[] = []
    const realList = backend.storage.listJobs.bind(backend.storage)
    backend.storage.listJobs = async () => {
      reads.push('listJobs')
      return realList()
    }
    return {
      reads,
      backend: {
        ...backend,
        requiresLogin: true,
        auth: {
          currentUser: async () => ALICE,
          signIn: async () => {},
          signOut: async () => {},
          isMember,
          onChange: () => () => {},
        },
      },
    }
  }

  test('a non-member sees 无权限 and the app never reads a single job', async () => {
    const { backend, reads } = guarded(async () => false)
    render(<App backend={backend} />)
    expect(await screen.findByRole('heading', { name: '无权限' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 30))
    expect(reads).toEqual([])
    expect(screen.queryByRole('heading', { name: '简历智能筛选', level: 1 })).toBeNull()
  })

  test('while the member check is still running nothing is read either', async () => {
    let answer: (v: boolean) => void = () => {}
    const { backend, reads } = guarded(() => new Promise<boolean>((r) => (answer = r)))
    render(<App backend={backend} />)
    await new Promise((r) => setTimeout(r, 30))
    expect(reads).toEqual([])
    answer(true)
    expect(await screen.findByRole('heading', { name: '简历智能筛选' })).toBeTruthy()
    await waitFor(() => expect(reads).toEqual(['listJobs']))
  })

  test('a failed member check keeps the data closed too', async () => {
    const { backend, reads } = guarded(() => Promise.reject(new Error('timeout')))
    render(<App backend={backend} />)
    expect(await screen.findByRole('heading', { name: '无法确认成员身份' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 30))
    expect(reads).toEqual([])
  })
})
