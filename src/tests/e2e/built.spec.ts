import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { canvasHasInk, cards, createJob, demoJd, fixture, upload, waitAllDone, watch } from './helpers'

// The same app, but the production bundle. The dev server hides problems that only the bundle
// has: a PDF worker that did not get a URL, a lazy chunk that is missing. Reading a PDF and a
// DOCX in the browser, drawing the chart and opening the drawer touch all of them.
test('the production bundle reads a PDF and a DOCX, scores them and draws the chart', async ({ page }) => {
  const { problems } = await watch(page)
  const failedRequests: string[] = []
  page.on('response', (r) => {
    if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`)
  })

  await page.goto('/')
  await createJob(page, '高级财务分析师', demoJd())
  await upload(page, fixture('sample.pdf'), fixture('sample.docx'))
  await waitAllDone(page, 2)

  const radar = cards(page).first().locator('.chart-full canvas')
  await expect.poll(() => canvasHasInk(radar)).toBe(true)

  // The text came out of the real files, so the worker and mammoth both ran in the browser.
  await cards(page).first().getByRole('button', { name: '查看原文' }).click()
  const drawer = page.getByRole('dialog', { name: '简历原文' })
  await expect(drawer.locator('.body')).toContainText(/林晓雯|周明哲/)
  await expect(drawer.locator('mark').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await cards(page).nth(1).locator('.cand-head').click()
  await cards(page).nth(1).getByRole('button', { name: '查看原文' }).click()
  await expect(drawer.locator('.body')).toContainText(/林晓雯|周明哲/)

  expect(failedRequests).toEqual([])
  expect(problems).toEqual([])
})

test('the production bundle contains no WorkBuddy SDK when built for the local backend', async () => {
  // Every file the build wrote, not just the scripts index.html names: the SDK would sit in a
  // lazily loaded chunk that the page never references until the workbuddy backend is chosen.
  const assets = path.join(import.meta.dirname, '../../dist/e2e/assets')
  const scripts = readdirSync(assets).filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))
  expect(scripts.length).toBeGreaterThan(1)
  for (const file of scripts) {
    const body = readFileSync(path.join(assets, file), 'utf8')
    expect(body, file).not.toContain('createWorkBuddyCloud')
    expect(body, file).not.toContain('CloudOpenAIError')
  }
})
