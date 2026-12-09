import mammoth from 'mammoth'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

export const MAX_FILE_BYTES = 20 * 1024 * 1024

/** Fewer non-whitespace characters than this means the file has no usable text layer. */
const MIN_TEXT_CHARS = 50

export type ParseErrorReason = 'unsupported_type' | 'too_large' | 'no_text' | 'corrupt'

export class ParseError extends Error {
  constructor(
    public reason: ParseErrorReason,
    message: string,
  ) {
    super(message)
    this.name = 'ParseError'
  }
}

export const PARSE_ERROR_TEXT: Record<ParseErrorReason, string> = {
  unsupported_type: '不支持的文件格式，请上传 PDF 或 DOCX 文件（旧版 .doc 请先另存为 DOCX）。',
  too_large: '文件超过 20 MB，请压缩后重新上传。',
  no_text: '无法提取文字：疑似扫描版 PDF（暂不支持 OCR），请上传可复制文字的 PDF 或 DOCX。',
  corrupt: '文件已损坏或无法打开，请检查后重新上传。',
}

const fail = (reason: ParseErrorReason): never => {
  throw new ParseError(reason, PARSE_ERROR_TEXT[reason])
}

interface ResumeFile {
  name: string
  size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

// In a browser pdf.js runs in a worker bundled by Vite; in Node (tests) there is no Worker and
// it falls back to running in the main thread.
if (typeof Worker !== 'undefined') pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

async function parsePdf(buffer: ArrayBuffer): Promise<string> {
  // pdf.js releases the document through the loading task, not through the document proxy.
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0 })
  let doc: Awaited<typeof task.promise>
  try {
    doc = await task.promise
  } catch {
    await task.destroy().catch(() => undefined)
    return fail('corrupt')
  }
  try {
    const pages: string[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '')
      }
      pages.push(text)
    }
    return pages.join('\n')
  } catch {
    return fail('corrupt')
  } finally {
    await task.destroy().catch(() => undefined)
  }
}

async function parseDocx(buffer: ArrayBuffer): Promise<string> {
  // mammoth's Node entry reads `buffer` and its browser entry reads `arrayBuffer`; give it both
  // so the same code works in the browser bundle and under Node (tests).
  const input = typeof Buffer !== 'undefined' ? { buffer: Buffer.from(buffer), arrayBuffer: buffer } : { arrayBuffer: buffer }
  try {
    const { value } = await mammoth.extractRawText(input as { arrayBuffer: ArrayBuffer })
    return value
  } catch {
    return fail('corrupt')
  }
}

/** Extract plain text from a PDF or DOCX resume. Checks size, then type, then reads the bytes. */
export async function parseResume(file: ResumeFile): Promise<string> {
  if (file.size > MAX_FILE_BYTES) fail('too_large')
  // The dot must follow a base name: ".pdf" is a hidden file called "pdf", not a PDF.
  const extension = file.name.toLowerCase().match(/[^.]\.([a-z0-9]+)$/)?.[1]
  if (extension !== 'pdf' && extension !== 'docx') fail('unsupported_type')

  const buffer = await file.arrayBuffer()
  const text = extension === 'pdf' ? await parsePdf(buffer) : await parseDocx(buffer)
  const normalised = text.replace(/\r\n?/g, '\n')
  if (normalised.replace(/\s/g, '').length < MIN_TEXT_CHARS) fail('no_text')
  return normalised
}
