import { isAbsolute, relative, resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import config from '../../vite.config'

// Path arithmetic only: these tests never open anything inside cvs/.
const srcRoot = resolve(__dirname, '../..')
const repoRoot = resolve(srcRoot, '..')

function covers(allowed: string, target: string): boolean {
  const rel = relative(resolve(srcRoot, allowed), target)
  return rel === '' || (rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel))
}

describe('dev server file access (server.fs.allow)', () => {
  const allow = config.server?.fs?.allow ?? []

  test('is set explicitly, so Vite does not fall back to a wider default', () => {
    expect(allow.length).toBeGreaterThan(0)
  })

  test('does not reach cvs/, which holds real people’s resumes (the server listens on 0.0.0.0)', () => {
    for (const entry of allow) {
      expect(covers(entry, resolve(repoRoot, 'cvs')), `"${entry}" would serve cvs/`).toBe(false)
    }
  })

  test('does not reach the repository root or other folders beside src/', () => {
    for (const entry of allow) {
      expect(covers(entry, repoRoot), `"${entry}" covers the repository root`).toBe(false)
      expect(covers(entry, resolve(repoRoot, 'demo')), `"${entry}" would serve demo/`).toBe(false)
    }
  })

  test('still covers src/ and prompts/, which core/prompt.ts imports from', () => {
    expect(allow.some((e) => covers(e, resolve(srcRoot, 'core/prompt.ts')))).toBe(true)
    expect(allow.some((e) => covers(e, resolve(repoRoot, 'prompts/scoring-prompt.md')))).toBe(true)
  })
})
