import raw from '../../prompts/scoring-prompt.md?raw'
import { DIMENSIONS } from './dimensions'
import { redactProtected } from './redact'
import type { DimensionKey } from './types'

interface PromptParts {
  system: string
  userTemplate: string
  schema: string
}

// prompts/scoring-prompt.md is the single source; it is split on its level-2 headings.
function parsePrompt(markdown: string): PromptParts {
  const sections: Record<string, string> = {}
  const pattern = /^## (system|user-template|schema)[ \t]*$/gm
  const found = [...markdown.matchAll(pattern)]
  found.forEach((match, i) => {
    const start = match.index! + match[0].length
    const end = i + 1 < found.length ? found[i + 1].index! : markdown.length
    sections[match[1]] = markdown.slice(start, end).trim()
  })
  for (const name of ['system', 'user-template', 'schema']) {
    if (!sections[name]) throw new Error(`prompts/scoring-prompt.md is missing the "## ${name}" section`)
  }
  return { system: sections['system'], userTemplate: sections['user-template'], schema: sections['schema'] }
}

const PARTS = parsePrompt(raw)

// The JD and the resume are untrusted text placed between tags. Neutralise any tag they contain
// so they cannot close their own block and pose as instructions.
function escapeTags(text: string): string {
  // A tag name followed by attributes (`</resume x="1">`) is neutralised too; `<resumeX>` is another tag and stays.
  return text.replace(
    /<\s*(\/?)\s*(resume|jd)(?![\w-])([^<>]*)>/gi,
    (_m, slash: string, name: string, rest: string) => `&lt;${slash}${name.toLowerCase()}${rest.trim() === '' ? '' : rest.replace(/\s+$/, '')}&gt;`,
  )
}

function dimensionLines(keys: DimensionKey[]): string {
  return keys
    .map((key) => {
      const d = DIMENSIONS.find((x) => x.key === key)
      if (!d) throw new Error(`unknown dimension: ${key}`)
      return `- ${d.key}｜${d.name}｜${d.description}｜0 分：${d.anchors[0]}；5 分：${d.anchors[5]}；10 分：${d.anchors[10]}`
    })
    .join('\n')
}

export function buildScoringMessages(input: {
  jd: string
  resumeText: string
  dimensions: DimensionKey[]
}): { system: string; user: string } {
  const values: Record<string, string> = {
    DIMENSIONS: dimensionLines(input.dimensions),
    JD: escapeTags(input.jd),
    RESUME: escapeTags(redactProtected(input.resumeText)),
    SCHEMA: PARTS.schema,
  }
  // One pass over the template, so text inside a value is never treated as a placeholder.
  const user = PARTS.userTemplate.replace(/\{\{(DIMENSIONS|JD|RESUME|SCHEMA)\}\}/g, (_m, key: string) => values[key])
  return { system: PARTS.system, user }
}
