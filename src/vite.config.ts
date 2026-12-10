import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vitest/config'

const port = Number(process.env.PORT) || 5173

// Publishing uploads only src/; the scoring prompt normally lives in ../prompts, outside that
// directory. When the source prompt is absent (sandbox build), fall back to the in-tree copy so
// the build stays faithful without editing core/ or the prompt's single source of truth.
function promptFallback(): Plugin {
  const original = resolve(__dirname, '../prompts/scoring-prompt.md')
  const fallback = resolve(__dirname, 'adapters/workbuddy/scoring-prompt.md')
  return {
    name: 'scoring-prompt-fallback',
    enforce: 'pre',
    resolveId(source) {
      if (source.endsWith('prompts/scoring-prompt.md?raw') && !existsSync(original)) {
        return fallback + '?raw'
      }
      return null
    },
  }
}

export default defineConfig({
  plugins: [promptFallback(), react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port,
    allowedHosts: true,
    // The server listens on 0.0.0.0, so anything allowed here is readable by anyone who can reach the
    // port. src/ is the project root; prompts/ is imported by core/prompt.ts. Not '..': that would also
    // serve cvs/ (real resumes) and everything else in the repository.
    fs: { allow: ['.', '../prompts'] },
  },
  preview: {
    host: '0.0.0.0',
    port,
    allowedHosts: true,
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
    globals: true,
  },
})
