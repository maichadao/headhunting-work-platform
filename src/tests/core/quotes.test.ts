import { findQuoteRange, markQuotes } from '../../core/quotes'
import { verifyQuote } from '../../core/validate'

describe('findQuoteRange', () => {
  test('returns the offsets of an exact quote', () => {
    const text = '教育背景\n复旦大学 金融硕士\n工作经历'
    const range = findQuoteRange(text, '金融硕士')!
    expect(text.slice(range[0], range[1])).toBe('金融硕士')
  })

  test('a quote the model wrote on one line is found across a line break and spaces in the resume', () => {
    const text = '负责 年度\n预算 编制，覆盖 8 个业务线'
    const range = findQuoteRange(text, '年度预算编制')!
    expect(text.slice(range[0], range[1])).toBe('年度\n预算 编制')
  })

  test('the range starts at the first visible character and ends after the last', () => {
    const text = 'a  使用 Excel  b'
    const range = findQuoteRange(text, '  使用 Excel ')!
    expect(text.slice(range[0], range[1])).toBe('使用 Excel')
  })

  test('a full-width space inside the resume is ignored too', () => {
    const text = '财务　分析'
    const range = findQuoteRange(text, '财务分析')!
    expect(text.slice(range[0], range[1])).toBe('财务　分析')
  })

  test('returns the first of several occurrences', () => {
    const text = 'Excel 用于预算；Excel 用于分析'
    expect(findQuoteRange(text, 'Excel')).toEqual([0, 5])
  })

  test.each([['不存在的句子'], [''], ['   \n ']])('returns null for %j', (quote) => {
    expect(findQuoteRange('林晓雯 使用 Excel', quote)).toBeNull()
  })

  test('agrees with verifyQuote on what counts as present', () => {
    const text = '2018.07-2021.03  星河制造集团\n- 负责 月度经营分析'
    for (const quote of ['星河制造集团', '负责月度经营分析', '2018.07-2021.03星河', '星河 制造', '集团 财务', '']) {
      expect(findQuoteRange(text, quote) !== null).toBe(verifyQuote(quote, text))
    }
  })
})

describe('markQuotes', () => {
  test('no quotes → one plain segment with the whole text', () => {
    expect(markQuotes('abc', [])).toEqual([{ text: 'abc', marked: false }])
  })

  test('empty text → no segments', () => {
    expect(markQuotes('', ['x'])).toEqual([])
  })

  test('marks the quote and keeps the text around it, so joining the pieces gives the original', () => {
    const text = '前面 使用 SQL 搭建看板 后面'
    const segments = markQuotes(text, ['使用SQL搭建看板'])
    expect(segments).toEqual([
      { text: '前面 ', marked: false },
      { text: '使用 SQL 搭建看板', marked: true },
      { text: ' 后面', marked: false },
    ])
    expect(segments.map((s) => s.text).join('')).toBe(text)
  })

  test('quotes that overlap become one mark', () => {
    const segments = markQuotes('abcdefgh', ['abcde', 'cdefg'])
    expect(segments).toEqual([
      { text: 'abcdefg', marked: true },
      { text: 'h', marked: false },
    ])
  })

  test('quotes that touch become one mark', () => {
    expect(markQuotes('abcd', ['ab', 'cd'])).toEqual([{ text: 'abcd', marked: true }])
  })

  test('a quote inside another is absorbed', () => {
    expect(markQuotes('abcdef', ['bcde', 'cd'])).toEqual([
      { text: 'a', marked: false },
      { text: 'bcde', marked: true },
      { text: 'f', marked: false },
    ])
  })

  test('quotes not in the text are ignored; order of quotes does not matter', () => {
    const a = markQuotes('一二三四五', ['四五', '缺失', '一二'])
    const b = markQuotes('一二三四五', ['一二', '四五'])
    expect(a).toEqual(b)
    expect(a).toEqual([
      { text: '一二', marked: true },
      { text: '三', marked: false },
      { text: '四五', marked: true },
    ])
  })

  test('text with regex or HTML characters is returned untouched', () => {
    const text = '<b>$&</b> (a+b)* [x]'
    expect(markQuotes(text, ['(a+b)*']).map((s) => s.text).join('')).toBe(text)
  })
})
