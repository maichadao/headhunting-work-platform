import { statSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { board, canvasHasInk, cards, createJob, demoJd, fixture, openSettings, percents, saveJd, upload, waitAllDone, watch, writes } from './helpers'

test('upload, rank, reweight, rescore, duplicate, failure, persistence and the resume drawer', async ({ page }) => {
  const { problems } = await watch(page)
  const requests: string[] = []
  page.on('request', (r) => {
    // The dev server's own module and HMR traffic is not the app talking to anything.
    if (!/\/(@vite|@fs|@id|node_modules)\//.test(r.url())) requests.push(r.url())
  })

  // 1. A fresh page offers to create a job; create one and save its JD.
  await page.goto('/')
  await expect(page.getByRole('button', { name: '+ 新建岗位' })).toBeVisible()
  await createJob(page, '高级财务分析师', demoJd())

  // 2. Two resumes in, two cards out, and the progress indicator is gone when they are done.
  await upload(page, fixture('sample.pdf'), fixture('sample.docx'))
  await waitAllDone(page, 2)
  await expect(page.getByText(/^进度 \d+\/\d+$/)).toHaveCount(0)

  // 3. The first card is open: a radar that really painted, x/10 scores, and a verified quote.
  const first = cards(page).first()
  await expect(first.getByRole('button', { expanded: true })).toBeVisible()
  const radar = first.locator('.chart-full canvas')
  await expect(radar).toBeVisible()
  await expect.poll(() => canvasHasInk(radar)).toBe(true)
  await expect(first.getByText(/\d+\/10/).first()).toBeVisible()
  await expect(first.getByText('✓ 已核实').first()).toBeVisible()
  const ranked = await board(page)
  expect(ranked.map((r) => r.rank)).toEqual(['1', '2'])
  expect(ranked[0].total!).toBeGreaterThanOrEqual(ranked[1].total!)
  expect(new Set(ranked.map((r) => r.name))).toEqual(new Set(['林晓雯', '周明哲']))

  // 4. Changing a weight re-sorts the board and calls the model zero times: no candidate is
  //    written, no card ever shows 打分中, and nothing goes over the network.
  await page.evaluate(() => {
    const w = window as unknown as { __sawScoring: boolean }
    w.__sawScoring = false
    new MutationObserver(() => {
      if (document.querySelector('[data-status=scoring], [data-status=parsing]')) w.__sawScoring = true
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-status'] })
  })
  const before = await writes(page)
  const requestsBefore = requests.length
  await page.getByRole('group', { name: '核心技能匹配' }).getByRole('button', { name: '重要程度 5' }).click()
  await expect(page.getByRole('group', { name: '核心技能匹配' }).locator('.pct')).toHaveText('29%')
  await expect.poll(async () => (await board(page)).map((r) => r.total)).not.toEqual(ranked.map((r) => r.total))
  await page.waitForTimeout(300) // give a wrongly triggered scoring time to show itself
  const after = await writes(page)
  expect(after.jobs).toBeGreaterThan(before.jobs) // the weights were saved ...
  expect(after.candidates).toBe(before.candidates) // ... and no candidate was touched
  expect(await page.evaluate(() => (window as unknown as { __sawScoring: boolean }).__sawScoring)).toBe(false)
  expect(requests.slice(requestsBefore)).toEqual([])
  const reweighted = await board(page)
  for (let i = 1; i < reweighted.length; i++) expect(reweighted[i - 1].total!).toBeGreaterThanOrEqual(reweighted[i].total!)

  // 5. Unticking 学历背景 hands its share to the others; what is left adds up to 100.
  await page.getByRole('group', { name: '学历背景' }).getByRole('checkbox').uncheck()
  await expect.poll(async () => (await percents(page))['学历背景']).toBeNull()
  const afterUntick = await percents(page)
  const shown = Object.values(afterUntick).filter((p): p is number => p !== null)
  expect(shown).toHaveLength(4)
  expect(shown.reduce((a, b) => a + b, 0)).toBe(100)

  // 6. Ticking 职业稳定性 scores that one dimension for both candidates, and only then.
  const beforeTick = await writes(page)
  await page.getByRole('group', { name: '职业稳定性' }).getByRole('checkbox').check()
  await expect.poll(async () => (await writes(page)).candidates).toBeGreaterThan(beforeTick.candidates)
  await waitAllDone(page, 2)
  for (let i = 0; i < 2; i++) {
    const card = cards(page).nth(i)
    if ((await card.getByRole('button', { expanded: true }).count()) === 0) await card.locator('.cand-head').click()
    const row = card.locator('.dim-item', { hasText: '职业稳定性' })
    await expect(row).toBeVisible()
    await expect(row.getByText(/^(\d+\/10|未提及)$/)).toBeVisible() // a result, not 待评
  }

  // 6b. 重经验 turns on nothing that has not been scored yet (职业稳定性 now has scores), so it
  //     only re-sorts. This is the check the plan wanted at step 4, moved to where it is true.
  const beforePreset = await writes(page)
  const totalsBeforePreset = (await board(page)).map((r) => r.total)
  await page.getByRole('button', { name: '重经验' }).click()
  // Levels 5+5+4+4+3+2 = 23, so 工作经验深度 is 5/23 = 21.7%, shown as 22; the six shares add up to 100.
  await expect.poll(async () => (await percents(page))['工作经验深度']).toBe(22)
  const presetShares = Object.values(await percents(page)).filter((p): p is number => p !== null)
  expect(presetShares).toHaveLength(6)
  expect(presetShares.reduce((a, b) => a + b, 0)).toBe(100)
  await expect.poll(async () => (await board(page)).map((r) => r.total)).not.toEqual(totalsBeforePreset)
  await page.waitForTimeout(300)
  expect((await writes(page)).candidates).toBe(beforePreset.candidates)

  // 7. Editing the JD marks both candidates 待重评 and starts nothing by itself; 重新评分 brings them back.
  const beforeJd = await writes(page)
  await saveJd(page, `${demoJd()}\n7. 熟悉 Power BI 报表开发。`)
  await expect(page.locator('[data-testid=candidate-card][data-status=stale]')).toHaveCount(2)
  await expect(page.getByText('JD 已修改，2 位候选人待重评')).toBeVisible()
  await page.waitForTimeout(300)
  expect((await writes(page)).candidates).toBe(beforeJd.candidates)
  await page.getByRole('button', { name: '重新评分' }).click()
  await waitAllDone(page, 2)
  await expect(page.getByText(/待重评/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '重新评分' })).toHaveCount(0)

  // 8. The same file again is turned away.
  await upload(page, fixture('sample.pdf'))
  await expect(page.getByText('已存在：sample.pdf')).toBeVisible()
  await expect(cards(page)).toHaveCount(2)

  // 9. A legacy .doc becomes a failed card with the reason and a retry button, and survives a reload.
  await upload(page, fixture('legacy.doc'))
  const failed = page.locator('[data-testid=candidate-card][data-status=failed]')
  await expect(failed).toHaveCount(1)
  await expect(failed.getByText('不支持的文件格式，请上传 PDF 或 DOCX 文件（旧版 .doc 请先另存为 DOCX）。')).toBeVisible()
  await expect(failed.getByRole('button', { name: '重试' })).toBeVisible()
  await page.reload()
  await expect(cards(page)).toHaveCount(3)
  await expect(page.locator('[data-testid=candidate-card][data-status=failed]')).toHaveCount(1)
  await expect(page.locator('[data-testid=candidate-card][data-status=done]')).toHaveCount(2)
  await expect(page.getByRole('button', { name: /高级财务分析师/ })).toHaveAttribute('aria-current', 'true')
  await openSettings(page)
  await expect(page.getByRole('textbox', { name: '岗位 JD' })).toHaveValue(/熟悉 Power BI 报表开发/)

  // 10. 查看原文: the text with the quotes marked, and a download link that serves the original bytes.
  await cards(page).first().getByRole('button', { name: '查看原文' }).click()
  const drawer = page.getByRole('dialog', { name: '简历原文' })
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('mark').first()).toBeVisible()
  const link = drawer.getByRole('link', { name: '下载原件' })
  await expect(link).toHaveAttribute('href', /^blob:/)
  const name = (await board(page))[0].name
  const served = await page.evaluate(async (href) => (await (await fetch(href)).blob()).size, (await link.getAttribute('href'))!)
  expect(served).toBe(statSync(fixture(name === '林晓雯' ? 'sample.pdf' : 'sample.docx')).size)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)

  expect(problems).toEqual([])
})

test('a second visit in a fresh browser context starts empty', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(/还没有岗位/)).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
})
