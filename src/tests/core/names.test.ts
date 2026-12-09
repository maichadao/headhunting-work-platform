import { nameFromFileName } from '../../core/names'

describe('nameFromFileName', () => {
  test.each([
    ['简历-赵一鸣-2026.pdf', '赵一鸣'],
    ['钱二宝的简历.pdf', '钱二宝'],
    ['个人简历-孙三多.pdf', '孙三多'],
    ['周明哲_简历.docx', '周明哲'],
    ['林晓雯-简历.pdf', '林晓雯'],
    ['方子墨的简历.docx', '方子墨'],
    ['杜海川简历.pdf', '杜海川'],
    ['许雨桐-个人简历.pdf', '许雨桐'],
    ['吴子豪-简历-2026.pdf', '吴子豪'],
  ])('%s → %s', (fileName, expected) => {
    expect(nameFromFileName(fileName)).toBe(expected)
  })

  test.each([
    ['李四光的简历（求职文案或解决方案）.docx', '李四光'],
    ['王五(最新版).pdf', '王五'],
    ['赵六【财务】.pdf', '赵六'],
    ['  郑七 .pdf', '郑七'],
  ])('drops bracketed notes and spaces: %s → %s', (fileName, expected) => {
    expect(nameFromFileName(fileName)).toBe(expected)
  })

  test.each([
    ['John_Smith_Resume.pdf', 'John Smith'],
    ['John Smith - Resume.docx', 'John Smith'],
    ['CV-Jane Doe.pdf', 'Jane Doe'],
    ['Jane Doe cv 2025.pdf', 'Jane Doe'],
  ])('handles English file names: %s → %s', (fileName, expected) => {
    expect(nameFromFileName(fileName)).toBe(expected)
  })

  test('does not cut the letters "cv" or "resume" out of the middle of a word', () => {
    expect(nameFromFileName('Vance.pdf')).toBe('Vance')
    expect(nameFromFileName('Resumed Lee.pdf')).toBe('Resumed Lee')
  })

  test.each([
    ['简历.pdf', '简历'],
    ['个人简历.docx', '个人简历'],
    ['2026.pdf', '2026'],
    ['resume.pdf', 'resume'],
    ['简历-2026.pdf', '简历-2026'],
  ])('falls back to the file name without extension when nothing is left: %s → %s', (fileName, expected) => {
    expect(nameFromFileName(fileName)).toBe(expected)
  })

  test('a file name without an extension is still cleaned', () => {
    expect(nameFromFileName('钱二宝的简历')).toBe('钱二宝')
  })

  test('only the last extension is removed', () => {
    expect(nameFromFileName('v2.0 陈八.pdf')).toBe('v2.0 陈八')
  })
})
