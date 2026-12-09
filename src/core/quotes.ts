export interface Segment {
  text: string
  marked: boolean
}

/**
 * Where `quote` first appears in `text`, as [start, end) offsets into the original text.
 * Whitespace is ignored on both sides, the same rule verifyQuote uses, so a quote that the
 * model joined across a line break is still found. Null when absent or when the quote is blank.
 */
export function findQuoteRange(text: string, quote: string): [number, number] | null {
  const wanted = quote.replace(/\s/g, '')
  if (wanted === '') return null
  let squashed = ''
  const origin: number[] = [] // origin[i] = offset in `text` of squashed[i]
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue
    squashed += text[i]
    origin.push(i)
  }
  const at = squashed.indexOf(wanted)
  if (at < 0) return null
  return [origin[at], origin[at + wanted.length - 1] + 1]
}

/** Cut `text` into plain and marked pieces. Overlapping or touching matches become one mark. */
export function markQuotes(text: string, quotes: string[]): Segment[] {
  const ranges = quotes
    .map((q) => findQuoteRange(text, q))
    .filter((r): r is [number, number] => r !== null)
    .sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const [start, end] of ranges) {
    const last = merged[merged.length - 1]
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  const out: Segment[] = []
  let pos = 0
  for (const [start, end] of merged) {
    if (start > pos) out.push({ text: text.slice(pos, start), marked: false })
    out.push({ text: text.slice(start, end), marked: true })
    pos = end
  }
  if (pos < text.length) out.push({ text: text.slice(pos), marked: false })
  return out
}
