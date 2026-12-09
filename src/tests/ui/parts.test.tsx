// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CandidateCard, type CandidateCardProps } from '../../components/CandidateCard'
import { JobList } from '../../components/JobList'
import { RadarChart } from '../../components/RadarChart'
import { ResumeDrawer } from '../../components/ResumeDrawer'
import { UploadZone } from '../../components/UploadZone'
import { BackendProvider } from '../../hooks/useBackend'
import { rankCandidates } from '../../core/rank'
import type { DimensionScore } from '../../core/types'
import { dimsEnabled, makeCandidate, makeJob, okScore } from '../helpers/factories'
import { makeBackend, withStubbedResumeUrl } from '../helpers/backend'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.doUnmock('echarts/core')
})

const DIMS = ['education', 'skills', 'experience'] as const
const job = makeJob({ dimensions: dimsEnabled([...DIMS]) })

function rowFor(over: Parameters<typeof makeCandidate>[0]) {
  return rankCandidates([makeCandidate({ jobId: job.id, scoredJdVersion: job.jdVersion, ...over })], job)[0]
}

function card(row: ReturnType<typeof rowFor>, over: Partial<CandidateCardProps> = {}) {
  const props: CandidateCardProps = {
    row,
    dims: [...DIMS],
    expanded: true,
    highlighted: false,
    onToggle: vi.fn(),
    onRetry: vi.fn(),
    onRemove: vi.fn(),
    onOpenResume: vi.fn(),
    ...over,
  }
  render(<CandidateCard {...props} />)
  return props
}

describe('CandidateCard', () => {
  const full = { education: okScore(8, '学历对口'), skills: okScore(6, '技能部分匹配'), experience: okScore(4, '经验偏少') }

  test('shows rank, name, total with one decimal, and file name', () => {
    card(rowFor({ name: '林晓雯', fileName: '林晓雯-简历.pdf', status: 'done', scores: full }))
    expect(screen.getByText('林晓雯')).toBeTruthy()
    expect(screen.getByText('林晓雯-简历.pdf')).toBeTruthy()
    expect(screen.getByTestId('total').textContent).toBe('60.0 分')
    expect(screen.getByLabelText('名次').textContent).toBe('1')
  })

  test('shows summary, every enabled dimension with x/10 and reason', () => {
    card(rowFor({ status: 'done', summary: '整体匹配度较高。', scores: full }))
    expect(screen.getByText('整体匹配度较高。')).toBeTruthy()
    expect(screen.getByText('8/10')).toBeTruthy()
    expect(screen.getByText('技能部分匹配')).toBeTruthy()
    expect(screen.getByText('经验偏少')).toBeTruthy()
  })

  test('a verified quote is marked ✓ and an unverified one ⚠ with the warning text', () => {
    const edu: DimensionScore = {
      ...okScore(8),
      evidence: [
        { quote: '复旦大学 金融硕士', verified: true },
        { quote: '主导公司 IPO', verified: false },
      ],
    }
    card(rowFor({ status: 'done', scores: { ...full, education: edu } }))
    expect(screen.getByText(/复旦大学 金融硕士/).textContent).toContain('✓')
    const bad = screen.getByText(/主导公司 IPO/)
    expect(bad.textContent).toContain('⚠')
    expect(bad.textContent).toContain('未能在原文中核实')
    expect(bad.className).toContain('bad')
  })

  test('not_mentioned shows 未提及 with no x/10, and a missing dimension shows 待评 and the incomplete tag', () => {
    const scores = { education: { score: null, status: 'not_mentioned' as const, reason: '简历没写', evidence: [] }, skills: okScore(6) }
    card(rowFor({ status: 'done', scores }))
    expect(screen.getAllByText('未提及').length).toBeGreaterThan(0)
    expect(screen.getByText('待评')).toBeTruthy()
    expect(screen.getByText(/不完整 · 工作经验深度 待评/)).toBeTruthy()
    expect(screen.getByLabelText('名次').textContent).toBe('—')
  })

  test('a failed card shows the error, no total, and 重试 calls onRetry', () => {
    const props = card(rowFor({ status: 'failed', error: '评分失败：网络错误' }))
    expect(screen.getByText('评分失败：网络错误')).toBeTruthy()
    expect(screen.getByTestId('total').textContent).toBe('— 分')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
  })

  test('a failed card without an error text still says something', () => {
    card(rowFor({ status: 'failed', error: undefined }))
    expect(screen.getByText('处理失败')).toBeTruthy()
  })

  test('an in-progress card says it is being processed and offers no retry', () => {
    card(rowFor({ status: 'scoring' }))
    expect(screen.getByText('打分中')).toBeTruthy()
    expect(screen.getByText(/正在处理/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  })

  test('a stale card is labelled 待重评 but keeps its scores visible', () => {
    card(rowFor({ status: 'done', scoredJdVersion: job.jdVersion - 1, scores: full }))
    expect(screen.getByText('待重评')).toBeTruthy()
    expect(screen.getByText('8/10')).toBeTruthy()
    expect(screen.getByLabelText('名次').textContent).toBe('—')
  })

  test('collapsed: no detail; the header toggles by click, Enter and Space', () => {
    const props = card(rowFor({ status: 'done', scores: full }), { expanded: false })
    expect(screen.queryByText('8/10')).toBeNull()
    const head = screen.getByRole('button', { expanded: false })
    fireEvent.click(head)
    fireEvent.keyDown(head, { key: 'Enter' })
    fireEvent.keyDown(head, { key: ' ' })
    fireEvent.keyDown(head, { key: 'a' })
    expect(props.onToggle).toHaveBeenCalledTimes(3)
  })

  test('buttons inside the open card do not toggle it', () => {
    const props = card(rowFor({ status: 'done', scores: full }))
    fireEvent.click(screen.getByRole('button', { name: '查看原文' }))
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(props.onOpenResume).toHaveBeenCalledTimes(1)
    expect(props.onRemove).toHaveBeenCalledTimes(1)
    expect(props.onToggle).not.toHaveBeenCalled()
  })

  test('a candidate name or quote with markup is shown as text, not as HTML', () => {
    const scores = { ...full, education: { ...okScore(8), reason: '<img src=x onerror=alert(1)>', evidence: [{ quote: '<b>粗体</b>', verified: true }] } }
    const { container } = render(<div />)
    card(rowFor({ name: '<script>x</script>', status: 'done', scores }))
    expect(container.ownerDocument.querySelector('script')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('<script>x</script>')).toBeTruthy()
  })

  test('the highlighted card gets the highlight class', () => {
    card(rowFor({ status: 'done', scores: full }), { highlighted: true })
    expect(screen.getByTestId('candidate-card').className).toContain('hl')
  })
})

describe('RadarChart', () => {
  test('draws a canvas for 3 or more dimensions, with the scores in its accessible name', () => {
    render(<RadarChart dims={[...DIMS]} scores={{ education: okScore(8), skills: okScore(6) }} size="full" />)
    const chart = screen.getByRole('img')
    expect(chart.getAttribute('aria-label')).toContain('学历背景 8/10')
    expect(chart.getAttribute('aria-label')).toContain('工作经验深度 待评')
    expect(chart.querySelector('canvas')).not.toBeNull()
  })

  test('fewer than 3 dimensions: the full size shows a table, the mini size shows nothing', () => {
    const two = ['education', 'skills'] as const
    const { container, rerender } = render(<RadarChart dims={[...two]} scores={{ education: okScore(8) }} size="full" />)
    expect(screen.getByRole('table', { name: '各维度得分' })).toBeTruthy()
    expect(screen.getByText('8/10')).toBeTruthy()
    expect(screen.getByText('待评')).toBeTruthy()
    rerender(<RadarChart dims={[...two]} scores={{}} size="mini" />)
    expect(container.innerHTML).toBe('')
  })

  test('if ECharts cannot start, the full size falls back to the table and does not throw', async () => {
    vi.resetModules()
    vi.doMock('echarts/core', async (importOriginal) => {
      const real = await importOriginal<typeof import('echarts/core')>()
      return { ...real, init: () => { throw new Error('no canvas') } }
    })
    const { RadarChart: Fresh } = await import('../../components/RadarChart')
    render(<Fresh dims={[...DIMS]} scores={{ education: { score: null, status: 'not_mentioned', reason: '', evidence: [] } }} size="full" />)
    await waitFor(() => expect(screen.getByRole('table', { name: '各维度得分' })).toBeTruthy())
    expect(screen.getByText('未提及')).toBeTruthy()
    vi.doUnmock('echarts/core')
    vi.resetModules()
  })

  test('unmounting disposes the chart without errors', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { unmount } = render(<RadarChart dims={[...DIMS]} scores={{}} size="mini" />)
    expect(() => unmount()).not.toThrow()
    expect(errors).not.toHaveBeenCalled()
  })
})

describe('ResumeDrawer', () => {
  async function open(over: Parameters<typeof makeCandidate>[0] = {}, onClose = vi.fn()) {
    const backend = withStubbedResumeUrl(makeBackend())
    const candidate = makeCandidate({
      resumeText: '林晓雯\n负责 年度\n预算编制\n使用 SQL 搭建看板',
      scores: {
        education: { ...okScore(7), evidence: [{ quote: '负责年度预算编制', verified: true }, { quote: '没有的话', verified: false }] },
        skills: { ...okScore(7), evidence: [{ quote: '使用 SQL 搭建看板', verified: true }] },
      },
      ...over,
    })
    render(
      <BackendProvider backend={backend}>
        <ResumeDrawer candidate={candidate} onClose={onClose} />
      </BackendProvider>,
    )
    return { onClose, candidate }
  }

  test('marks verified quotes, even across a line break, and never marks unverified ones', async () => {
    await open()
    const marks = Array.from(document.querySelectorAll('mark')).map((m) => m.textContent)
    expect(marks).toEqual(['负责 年度\n预算编制', '使用 SQL 搭建看板'])
    expect(document.body.textContent).toContain('林晓雯')
  })

  test('only quotes flagged verified are marked, even if an unverified one happens to be in the text', async () => {
    await open({
      resumeText: '使用 Excel 做分析\n主导预算编制',
      scores: { education: { ...okScore(7), evidence: [{ quote: '使用 Excel 做分析', verified: true }, { quote: '主导预算编制', verified: false }] } },
    })
    expect(Array.from(document.querySelectorAll('mark')).map((m) => m.textContent)).toEqual(['使用 Excel 做分析'])
  })

  test('offers the original file for download once its address is ready', async () => {
    const { candidate } = await open()
    const link = await screen.findByRole('link', { name: '下载原件' })
    expect(link.getAttribute('href')).toBe('blob:http://localhost/stub')
    expect(link.getAttribute('download')).toBe(candidate.fileName)
  })

  test('says so when the original is not in storage', async () => {
    const backend = makeBackend()
    render(
      <BackendProvider backend={backend}>
        <ResumeDrawer candidate={makeCandidate({ resumeText: 'x' })} onClose={() => {}} />
      </BackendProvider>,
    )
    expect((await screen.findByText(/原件不可用/)).textContent).toContain('找不到简历文件')
  })

  test('a candidate whose original was never stored says so without asking the storage for a file', async () => {
    const backend = makeBackend()
    let asked = 0
    const real = backend.storage.resumeUrl.bind(backend.storage)
    backend.storage.resumeUrl = async (path) => {
      asked++
      return real(path)
    }
    render(
      <BackendProvider backend={backend}>
        <ResumeDrawer candidate={makeCandidate({ resumeText: 'x', resumePath: '' })} onClose={() => {}} />
      </BackendProvider>,
    )
    expect((await screen.findByText(/原件不可用/)).textContent).toContain('没有保存原件')
    expect(asked).toBe(0)
  })

  test('a resume with no extracted text says so', async () => {
    await open({ resumeText: '', scores: {} })
    expect(screen.getByText(/没有提取到文字/)).toBeTruthy()
  })

  test('the close button, the backdrop and Escape all call onClose; focus starts on the close button', async () => {
    const { onClose } = await open()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '关闭' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    fireEvent.click(screen.getByTestId('drawer-mask'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  test('resume text containing markup is displayed as text', async () => {
    await open({ resumeText: '<img src=x onerror=alert(1)> 林晓雯', scores: {} })
    expect(document.querySelector('.drawer img')).toBeNull()
    expect(document.querySelector('.drawer .body')!.textContent).toContain('<img src=x')
  })
})

describe('UploadZone', () => {
  const pdf = () => new File(['x'], 'a.pdf')

  test('the file input accepts only .pdf and .docx, several at a time', () => {
    render(<UploadZone onFiles={async () => ({ skipped: [] })} progress={{ done: 0, total: 0 }} />)
    const input = screen.getByTestId('resume-input') as HTMLInputElement
    expect(input.accept).toBe('.pdf,.docx')
    expect(input.multiple).toBe(true)
  })

  test('chosen files are passed on; names that were skipped are reported as 已存在', async () => {
    const onFiles = vi.fn(async () => ({ skipped: ['a.pdf', 'b.pdf'] }))
    render(<UploadZone onFiles={onFiles} progress={{ done: 0, total: 0 }} />)
    fireEvent.change(screen.getByTestId('resume-input'), { target: { files: [pdf()] } })
    expect(await screen.findByText('已存在：a.pdf、b.pdf')).toBeTruthy()
    expect(onFiles).toHaveBeenCalledTimes(1)
  })

  test('dropping files uploads them, and the drag highlight goes away', async () => {
    const onFiles = vi.fn(async () => ({ skipped: [] }))
    render(<UploadZone onFiles={onFiles} progress={{ done: 0, total: 0 }} />)
    const zone = screen.getByRole('button', { name: '上传简历' })
    fireEvent.dragOver(zone)
    expect(zone.className).toContain('over')
    fireEvent.drop(zone, { dataTransfer: { files: [pdf()] } })
    expect(zone.className).not.toContain('over')
    await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(1))
  })

  test('a rejected upload shows the reason as an alert', async () => {
    render(<UploadZone onFiles={async () => { throw new Error('候选人列表还在加载，请稍后再上传') }} progress={{ done: 0, total: 0 }} />)
    fireEvent.change(screen.getByTestId('resume-input'), { target: { files: [pdf()] } })
    expect((await screen.findByRole('alert')).textContent).toContain('还在加载')
  })

  test('shows 进度 x/y only while a batch is running', () => {
    const { rerender } = render(<UploadZone onFiles={async () => ({ skipped: [] })} progress={{ done: 3, total: 12 }} />)
    expect(screen.getByRole('status').textContent).toBe('进度 3/12')
    rerender(<UploadZone onFiles={async () => ({ skipped: [] })} progress={{ done: 0, total: 0 }} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('when disabled it shows the reason and ignores files dropped on it', async () => {
    const onFiles = vi.fn(async () => ({ skipped: [] }))
    render(<UploadZone onFiles={onFiles} progress={{ done: 0, total: 0 }} disabledReason="请先填写并保存岗位 JD" />)
    const zone = screen.getByRole('button', { name: '上传简历' })
    expect(zone.textContent).toBe('请先填写并保存岗位 JD')
    expect(zone.getAttribute('aria-disabled')).toBe('true')
    fireEvent.drop(zone, { dataTransfer: { files: [pdf()] } })
    await new Promise((r) => setTimeout(r, 20))
    expect(onFiles).not.toHaveBeenCalled()
  })
})

describe('JobList', () => {
  test('a failed create shows the error and keeps the form open with the typed name', async () => {
    render(<JobList jobs={[]} selectedId={null} selectedCount={0} onSelect={() => {}} onCreate={async () => { throw new Error('disk full') }} />)
    fireEvent.click(screen.getByRole('button', { name: '+ 新建岗位' }))
    fireEvent.change(screen.getByLabelText('岗位名称'), { target: { value: '财务' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect((await screen.findByRole('alert')).textContent).toContain('disk full')
    expect((screen.getByLabelText('岗位名称') as HTMLInputElement).value).toBe('财务')
  })

  test('cancel closes the form; the selected job shows its candidate count', () => {
    const jobs = [makeJob({ title: '甲' }), makeJob({ title: '乙' })]
    render(<JobList jobs={jobs} selectedId={jobs[1].id} selectedCount={7} onSelect={() => {}} onCreate={async () => {}} />)
    expect(screen.getByText('7 位候选人')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '+ 新建岗位' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('岗位名称')).toBeNull()
  })
})
