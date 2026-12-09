import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_FILE_BYTES, PARSE_ERROR_TEXT, ParseError, parseResume } from '../../core/parse'
import { redactProtected } from '../../core/redact'

const fixture = (name: string) => join(__dirname, '../fixtures', name)

const load = (fileName: string, as: string = fileName) => {
  const b = readFileSync(fixture(fileName))
  return {
    name: as,
    size: b.length,
    arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer,
  }
}

const fromBytes = (name: string, bytes: Uint8Array) => ({
  name,
  size: bytes.length,
  arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
})

describe('parseResume', () => {
  test('pdf → text contains the name and body from the source md', async () => {
    const text = await parseResume(load('sample.pdf'))
    expect(text).toContain('林晓雯')
    expect(text).toContain('复旦大学')
    expect(text).toContain('使用 SQL 与 Power BI 搭建经营看板')
  })

  test('pdf text keeps one line per source line so field labels stay on their own line', async () => {
    const text = await parseResume(load('sample.pdf'))
    expect(text).toMatch(/^电话：138-0000-0011$/m)
    expect(text).toMatch(/^2021\.04-至今\s+云帆科技\s+高级财务分析师$/m)
  })

  test('docx → text contains the name and body from the source md', async () => {
    const text = await parseResume(load('sample.docx'))
    expect(text).toContain('周明哲')
    expect(text).toContain('南京大学')
    expect(text).toContain('Excel、VBA、SQL、Python、Tableau')
  })

  test('the text of a parsed resume can be redacted: protected fields go, the rest stays', async () => {
    const text = redactProtected(await parseResume(load('sample.pdf')))
    expect(text).not.toContain('性别：女')
    expect(text).not.toContain('籍贯：浙江杭州')
    expect(text).not.toContain('政治面貌')
    expect(text).toContain('电话：138-0000-0011')
  })

  test('a .doc file → unsupported_type', async () => {
    await expect(parseResume(load('legacy.doc'))).rejects.toMatchObject({ reason: 'unsupported_type' })
  })

  test.each(['resume.txt', 'resume.png', 'resume', 'resume.pdf.exe', '.pdf', '..docx'])('%s → unsupported_type', async (name) => {
    await expect(parseResume(fromBytes(name, new Uint8Array([1, 2, 3])))).rejects.toMatchObject({
      reason: 'unsupported_type',
    })
  })

  test('a scanned pdf with no text layer → no_text', async () => {
    await expect(parseResume(load('scanned.pdf'))).rejects.toMatchObject({ reason: 'no_text' })
  })

  test('a file over 20 MB → too_large, and its bytes are never read', async () => {
    const huge = {
      name: 'big.pdf',
      size: MAX_FILE_BYTES + 1,
      arrayBuffer: async (): Promise<ArrayBuffer> => {
        throw new Error('arrayBuffer must not be called for an oversized file')
      },
    }
    await expect(parseResume(huge)).rejects.toMatchObject({ reason: 'too_large' })
  })

  test('a file of exactly 20 MB is not rejected for its size', async () => {
    const edge = fromBytes('edge.pdf', new Uint8Array([1, 2, 3]))
    await expect(parseResume({ ...edge, size: MAX_FILE_BYTES })).rejects.not.toMatchObject({ reason: 'too_large' })
  })

  test('size is checked before the extension', async () => {
    const huge = { name: 'big.txt', size: MAX_FILE_BYTES + 1, arrayBuffer: async (): Promise<ArrayBuffer> => new ArrayBuffer(0) }
    await expect(parseResume(huge)).rejects.toMatchObject({ reason: 'too_large' })
  })

  test('garbage bytes named .pdf → corrupt', async () => {
    const junk = new TextEncoder().encode('this is not a pdf at all, just some plain text '.repeat(10))
    await expect(parseResume(fromBytes('broken.pdf', junk))).rejects.toMatchObject({ reason: 'corrupt' })
  })

  test('garbage bytes named .docx → corrupt', async () => {
    const junk = new TextEncoder().encode('this is not a zip archive '.repeat(10))
    await expect(parseResume(fromBytes('broken.docx', junk))).rejects.toMatchObject({ reason: 'corrupt' })
  })

  test('an empty file named .pdf → corrupt', async () => {
    await expect(parseResume(fromBytes('empty.pdf', new Uint8Array(0)))).rejects.toMatchObject({ reason: 'corrupt' })
  })

  test('the extension check ignores case', async () => {
    const text = await parseResume(load('sample.pdf', 'SAMPLE.PDF'))
    expect(text).toContain('林晓雯')
    const docx = await parseResume(load('sample.docx', 'Sample.DocX'))
    expect(docx).toContain('周明哲')
  })

  test('a failure is a ParseError and carries a readable message', async () => {
    const error = await parseResume(load('legacy.doc')).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ParseError)
    expect((error as ParseError).message.length).toBeGreaterThan(0)
  })
})

describe('PARSE_ERROR_TEXT', () => {
  test('has a Chinese message for every reason', () => {
    expect(Object.keys(PARSE_ERROR_TEXT).sort()).toEqual(['corrupt', 'no_text', 'too_large', 'unsupported_type'])
    for (const text of Object.values(PARSE_ERROR_TEXT)) expect(text).toMatch(/[一-龥]/)
  })

  test('the messages name the fix: format, size limit and OCR', () => {
    expect(PARSE_ERROR_TEXT.unsupported_type).toMatch(/PDF/)
    expect(PARSE_ERROR_TEXT.unsupported_type).toMatch(/DOCX/)
    expect(PARSE_ERROR_TEXT.too_large).toMatch(/20/)
    expect(PARSE_ERROR_TEXT.no_text).toMatch(/OCR|扫描/)
  })

  test('the file size limit is 20 MB', () => {
    expect(MAX_FILE_BYTES).toBe(20 * 1024 * 1024)
  })
})
