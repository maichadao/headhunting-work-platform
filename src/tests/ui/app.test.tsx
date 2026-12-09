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
