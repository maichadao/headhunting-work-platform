import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const port = Number(process.env.PORT) || 5173

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
