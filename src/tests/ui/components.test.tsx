// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../../App'
import { PARSE_ERROR_TEXT } from '../../core/parse'
import type { Backend } from '../../adapters/types'
import { fixtureFile, makeBackend, recordingLlm, withStubbedResumeUrl } from '../helpers/backend'

const JD = '岗位：财务分析师。要求：精通 Excel，负责财务分析与预算编制。'
const WAIT = { timeout: 5000 }

function renderApp(backend: Backend = makeBackend()) {
  render(<App backend={backend} />)
  return backend
}

async function createJob(title = '测试岗位', jd: string | null = JD) {
  fireEvent.click(await screen.findByRole('button', { name: '+ 新建岗位' }))
  fireEvent.change(screen.getByLabelText('岗位名称'), { target: { value: title } })
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  await screen.findByRole('button', { name: new RegExp(title) })
  if (jd !== null) await saveJd(jd)
}

async function saveJd(jd: string) {
  fireEvent.change(await screen.findByRole('textbox', { name: '岗位 JD' }), { target: { value: jd } })
  fireEvent.click(screen.getByRole('button', { name: '保存 JD' }))
  await screen.findByText('JD 已保存', undefined, WAIT)
}

function upload(...files: File[]) {
  fireEvent.change(screen.getByTestId('resume-input'), { target: { files } })
}

const cards = () => screen.queryAllByTestId('candidate-card')
const percentOf = (name: string) => within(screen.getByRole('group', { name })).queryByText(/%$/)?.textContent ?? null

async function waitForDone(count: number) {
  await waitFor(() => {
    expect(cards()).toHaveLength(count)
    expect(cards().every((c) => c.getAttribute('data-status') === 'done')).toBe(true)
  }, WAIT)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('jobs', () => {
  test('a new job appears in the list and is selected', async () => {
    renderApp()
    await createJob('测试岗位', null)
    const item = screen.getByRole('button', { name: /测试岗位/ })
    expect(item.getAttribute('aria-current')).toBe('true')
    expect(screen.getByText('岗位：测试岗位')).toBeTruthy()
    expect(screen.getByText('JD v1')).toBeTruthy()
  })

  test('with two jobs, clicking one shows its own JD and candidates', async () => {
    renderApp()
    await createJob('岗位甲', JD)
    upload(fixtureFile('sample.pdf'))
    await waitForDone(1)

    await createJob('岗位乙', '另一份 JD')
    expect(cards()).toHaveLength(0)
    expect((screen.getByRole('textbox', { name: '岗位 JD' }) as HTMLTextAreaElement).value).toBe('另一份 JD')

    fireEvent.click(screen.getByRole('button', { name: /岗位甲/ }))
    await waitForDone(1)
    expect((screen.getByRole('textbox', { name: '岗位 JD' }) as HTMLTextAreaElement).value).toBe(JD)
  })

  test('a blank title is created as 未命名岗位', async () => {
    renderApp()
    fireEvent.click(await screen.findByRole('button', { name: '+ 新建岗位' }))
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(await screen.findByRole('button', { name: /未命名岗位/ })).toBeTruthy()
  })
})

describe('dimension panel', () => {
  test('the 5 default dimensions each show 20%, the other 3 show nothing', async () => {
    renderApp()
    await createJob('测试岗位', null)
    for (const name of ['学历背景', '专业/行业相关度', '工作经验深度', '核心技能匹配', '量化业绩成果']) expect(percentOf(name)).toBe('20%')
    for (const name of ['职业稳定性', '成长轨迹', '语言与证书']) expect(percentOf(name)).toBeNull()
  })

  test('raising 核心技能 to level 5 redistributes to 29/17/18/18/18, which add up to 100', async () => {
    renderApp()
    await createJob('测试岗位', null)
    fireEvent.click(within(screen.getByRole('group', { name: '核心技能匹配' })).getByRole('button', { name: '重要程度 5' }))
    await waitFor(() => expect(percentOf('核心技能匹配')).toBe('29%'), WAIT)
    expect(percentOf('学历背景')).toBe('17%')
    expect(percentOf('专业/行业相关度')).toBe('18%')
    expect(percentOf('工作经验深度')).toBe('18%')
    expect(percentOf('量化业绩成果')).toBe('18%')
    const sum = ['学历背景', '专业/行业相关度', '工作经验深度', '核心技能匹配', '量化业绩成果'].reduce((acc, n) => acc + parseInt(percentOf(n)!, 10), 0)
    expect(sum).toBe(100)
  })

  test('unticking 学历背景 removes its percentage and greys the row', async () => {
    renderApp()
    await createJob('测试岗位', null)
    const row = screen.getByRole('group', { name: '学历背景' })
    fireEvent.click(within(row).getByRole('checkbox'))
    await waitFor(() => expect(percentOf('学历背景')).toBeNull(), WAIT)
    expect(row.className).toContain('off')
    expect(within(row).getAllByRole('button').every((b) => (b as HTMLButtonElement).disabled)).toBe(true)
    expect(percentOf('核心技能匹配')).toBe('25%')
  })

  test('a preset replaces the selection and the levels', async () => {
    renderApp()
    await createJob('测试岗位', null)
    fireEvent.click(screen.getByRole('button', { name: '重潜力' }))
    await waitFor(() => expect(percentOf('语言与证书')).not.toBeNull(), WAIT)
    expect(percentOf('成长轨迹')).not.toBeNull()
    expect(percentOf('工作经验深度')).toBeNull()
  })

  test('with every dimension unticked a hint says a composite cannot be computed', async () => {
    renderApp()
    await createJob('测试岗位', null)
    for (const name of ['学历背景', '专业/行业相关度', '工作经验深度', '核心技能匹配', '量化业绩成果']) {
      fireEvent.click(within(screen.getByRole('group', { name })).getByRole('checkbox'))
      await waitFor(() => expect(percentOf(name)).toBeNull(), WAIT)
    }
    expect(screen.getByText(/请至少勾选一个维度/)).toBeTruthy()
  })
})

describe('upload and ranking', () => {
  test('uploading is switched off until the JD has been saved', async () => {
    renderApp()
    await createJob('测试岗位', null)
    expect(screen.getByRole('button', { name: '上传简历' }).textContent).toContain('请先填写并保存岗位 JD')
    upload(fixtureFile('sample.pdf'))
    await new Promise((r) => setTimeout(r, 50))
    expect(cards()).toHaveLength(0)
    await saveJd(JD)
    expect(screen.getByRole('button', { name: '上传简历' }).textContent).toContain('拖拽 PDF')
  })

  test('two resumes become two cards; the best is first, expanded, and shows /10 scores and a radar', async () => {
    renderApp()
    await createJob()
    upload(fixtureFile('sample.pdf'), fixtureFile('sample.docx'))
    await waitForDone(2)
    const [first, second] = cards()
    const total = (card: HTMLElement) => parseFloat(within(card).getByTestId('total').textContent!)
    expect(total(first)).toBeGreaterThanOrEqual(total(second))
    expect(within(first).getByRole('button', { expanded: true })).toBeTruthy()
    expect(within(first).getAllByText(/\/10|未提及/).length).toBeGreaterThan(0)
    expect(within(first).getAllByRole('img', { name: /雷达图/ }).length).toBeGreaterThan(0)
    expect(within(first).getByText('1')).toBeTruthy()
    expect(within(second).getByText('2')).toBeTruthy()
    expect(within(second).getByRole('button', { expanded: false })).toBeTruthy()
  })

  test('clicking a collapsed card opens it, and clicking again closes it', async () => {
    renderApp()
    await createJob()
    upload(fixtureFile('sample.pdf'), fixtureFile('sample.docx'))
    await waitForDone(2)
    const second = cards()[1]
    const head = within(second).getByRole('button', { expanded: false })
    fireEvent.click(head)
    expect(within(second).getByRole('button', { name: '查看原文' })).toBeTruthy()
    fireEvent.click(within(second).getByRole('button', { expanded: true }))
    expect(within(second).queryByRole('button', { name: '查看原文' })).toBeNull()
  })

  test('the same file name again shows 已存在 and adds no card', async () => {
    const { llm, calls } = recordingLlm()
    renderApp(makeBackend(llm))
    await createJob()
    upload(fixtureFile('sample.pdf'))
    await waitForDone(1)
    const callsBefore = calls.length
    upload(fixtureFile('sample.pdf'))
    await waitFor(() => expect(screen.getByText('已存在：sample.pdf')).toBeTruthy(), WAIT)
    expect(cards()).toHaveLength(1)
    expect(calls.length).toBe(callsBefore)
  })

  test('a .doc file becomes a failed card with the reason and a 重试 button', async () => {
    renderApp()
    await createJob()
    upload(fixtureFile('legacy.doc'))
    await waitFor(() => expect(cards()).toHaveLength(1), WAIT)
    const [card] = cards()
    expect(card.getAttribute('data-status')).toBe('failed')
    expect(within(card).getByText(PARSE_ERROR_TEXT.unsupported_type)).toBeTruthy()
    expect(within(card).getByRole('button', { name: '重试' })).toBeTruthy()
    expect(within(card).getAllByText('—').length).toBeGreaterThan(0) // no rank, no total
  })

  test('a failed card is open by default, so its reason is visible without a click', async () => {
    renderApp()
    await createJob()
    upload(fixtureFile('scanned.pdf'))
    await waitFor(() => expect(within(cards()[0]).getByText(PARSE_ERROR_TEXT.no_text)).toBeTruthy(), WAIT)
  })
})

describe('JD edits', () => {
  test('changing the JD marks both cards 待重评 and shows the banner; 重新评分 clears it', async () => {
    const { llm, calls } = recordingLlm()
    renderApp(makeBackend(llm))
    await createJob()
    upload(fixtureFile('sample.pdf'), fixtureFile('sample.docx'))
    await waitForDone(2)
    const callsBefore = calls.length

    await saveJd(`${JD} 熟悉 SQL。`)
    await waitFor(() => expect(screen.getAllByText('待重评')).toHaveLength(2), WAIT)
    expect(screen.getByText('JD 已修改，2 位候选人待重评')).toBeTruthy()
    expect(calls.length).toBe(callsBefore)

    fireEvent.click(screen.getByRole('button', { name: '重新评分' }))
    await waitFor(() => expect(screen.queryAllByText('待重评')).toHaveLength(0), WAIT)
    await waitForDone(2)
    expect(screen.queryByRole('button', { name: '重新评分' })).toBeNull()
    expect(calls.length).toBe(callsBefore + 2)
  })

  test('a whitespace-only edit says nothing changed and marks nobody', async () => {
    renderApp()
    await createJob()
    upload(fixtureFile('sample.pdf'))
    await waitForDone(1)
    fireEvent.change(screen.getByRole('textbox', { name: '岗位 JD' }), { target: { value: `${JD}\n\n` } })
    fireEvent.click(screen.getByRole('button', { name: '保存 JD' }))
    expect(await screen.findByText('JD 没有实质变化，无需重评')).toBeTruthy()
    expect(screen.queryAllByText('待重评')).toHaveLength(0)
  })

  test('saving an unchanged JD says so and leaves the version alone', async () => {
    renderApp()
    await createJob('测试岗位', null)
    const save = screen.getByRole('button', { name: '保存 JD' }) as HTMLButtonElement
    expect(save.disabled).toBe(false) // always clickable: a dead grey button reads as broken
    expect(screen.getByText('当前文本与已保存的 JD 一致，改动后保存才会生效。')).toBeTruthy()
    fireEvent.click(save)
    expect(await screen.findByText('JD 没有改动，无需保存')).toBeTruthy()
    expect(screen.getByText('JD v1')).toBeTruthy()
  })

  test('a failed save shows the error and keeps the text so nothing is lost', async () => {
    const backend = makeBackend()
    renderApp(backend)
    await createJob('测试岗位', null)
    backend.storage.saveJob = async () => {
      throw new Error('disk full')
    }
    fireEvent.change(screen.getByRole('textbox', { name: '岗位 JD' }), { target: { value: '我的 JD' } })
    fireEvent.click(screen.getByRole('button', { name: '保存 JD' }))
    expect((await screen.findByText(/保存失败：disk full/)).getAttribute('role')).toBe('alert')
    expect((screen.getByRole('textbox', { name: '岗位 JD' }) as HTMLTextAreaElement).value).toBe('我的 JD')
  })
})

describe('resume drawer and delete', () => {
  test('查看原文 opens the drawer with highlighted quotes; Escape closes it', async () => {
    renderApp(withStubbedResumeUrl(makeBackend()))
    await createJob()
    upload(fixtureFile('sample.pdf'))
    await waitForDone(1)
    fireEvent.click(within(cards()[0]).getByRole('button', { name: '查看原文' }))
    const drawer = await screen.findByRole('dialog', { name: '简历原文' })
    expect(drawer.textContent).toContain('林晓雯')
    await waitFor(() => expect(within(drawer).getByRole('link', { name: '下载原件' })).toBeTruthy(), WAIT)
    expect(drawer.querySelectorAll('mark').length).toBeGreaterThan(0)
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), WAIT)
  })

  test('deleting asks first; declining keeps the card, accepting removes it', async () => {
    renderApp()
    await createJob()
    upload(fixtureFile('sample.pdf'), fixtureFile('sample.docx'))
    await waitForDone(2)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(within(cards()[0]).getByRole('button', { name: '删除' }))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(cards()).toHaveLength(2)
    fireEvent.click(within(cards()[0]).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(cards()).toHaveLength(1), WAIT)
  })
})
