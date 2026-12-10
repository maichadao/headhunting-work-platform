import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'

const root = path.join(import.meta.dirname, '../..')
export const fixture = (name: string): string => path.join(root, 'tests/fixtures', name)
export const demoJd = (): string => readFileSync(path.join(root, '../demo/jd-financial-analyst.md'), 'utf8')

declare global {
  interface Window {
    __writes: { jobs: number; candidates: number }
  }
}

/**
 * Watches the page from the start (before any app code runs):
 *  - console errors and uncaught exceptions are collected,
 *  - every write to the jobs and candidates stores of IndexedDB is counted. The simulated model
 *    runs inside the page, so "the model was called" cannot be seen as a network request; but a
 *    scored candidate is always written (claimed, then finished), so candidate writes show it.
 */
export async function watch(page: Page): Promise<{ problems: string[] }> {
  const problems: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(`exception: ${e.message}`))
  await page.addInitScript(() => {
    window.__writes = { jobs: 0, candidates: 0 }
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'jobs' || this.name === 'candidates') window.__writes[this.name]++
      return put.apply(this, args)
    }
  })
  return { problems }
}

export const writes = (page: Page) => page.evaluate(() => ({ ...window.__writes }))

export async function createJob(page: Page, title: string, jd: string): Promise<void> {
  await page.getByRole('button', { name: '+ 新建岗位' }).click()
  await page.getByLabel('岗位名称').fill(title)
  await page.getByRole('button', { name: '创建' }).click()
  await expect(page.getByRole('button', { name: new RegExp(title) })).toHaveAttribute('aria-current', 'true')
  await saveJd(page, jd)
}

/** The settings bar folds the JD and the weights; a job that already has a JD starts folded. */
export async function openSettings(page: Page): Promise<void> {
  const bar = page.getByRole('button', { name: '岗位设置' })
  if ((await bar.getAttribute('aria-expanded')) === 'false') await bar.click()
  await expect(page.getByRole('textbox', { name: '岗位 JD' })).toBeVisible()
}

export async function saveJd(page: Page, jd: string): Promise<void> {
  await openSettings(page)
  await page.getByRole('textbox', { name: '岗位 JD' }).fill(jd)
  await page.getByRole('button', { name: '保存 JD' }).click()
  await expect(page.getByRole('button', { name: '保存 JD' })).toBeDisabled() // saved: text equals the stored JD
}

export const cards = (page: Page): Locator => page.getByTestId('candidate-card')

export async function upload(page: Page, ...files: string[]): Promise<void> {
  await page.getByTestId('resume-input').setInputFiles(files)
}

export async function waitAllDone(page: Page, count: number): Promise<void> {
  await expect(cards(page)).toHaveCount(count)
  await expect(page.locator('[data-testid=candidate-card]:not([data-status=done])')).toHaveCount(0)
}

/** Name, rank text and total of every card, top to bottom. */
export async function board(page: Page): Promise<Array<{ name: string; rank: string; total: number | null }>> {
  return cards(page).evaluateAll((els) =>
    els.map((el) => {
      const total = el.querySelector('[data-testid=total]')?.textContent ?? ''
      return {
        name: el.querySelector('.name')?.textContent ?? '',
        rank: el.querySelector('[aria-label=名次]')?.textContent ?? '',
        total: /\d/.test(total) ? parseFloat(total) : null,
      }
    }),
  )
}

export async function percents(page: Page): Promise<Record<string, number | null>> {
  return page.locator('.dim-row').evaluateAll((rows) =>
    Object.fromEntries(
      rows.map((row) => {
        const pct = row.querySelector('.pct')?.textContent ?? ''
        return [row.getAttribute('aria-label') ?? '', pct ? parseInt(pct, 10) : null]
      }),
    ),
  )
}

/** True when the canvas has at least one painted pixel: the chart really drew something. */
export async function canvasHasInk(canvas: Locator): Promise<boolean> {
  return canvas.evaluate((el) => {
    const c = el as HTMLCanvasElement
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true
    return false
  })
}
