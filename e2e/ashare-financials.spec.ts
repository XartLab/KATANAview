// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// A 股财务分析（#2756，TSP C01–C03）：品种详情的「财务」。模拟源的 605990 的 2026 三季报 10-27 公告（packages/market/src/sim/cn-financials.ts），
// 公告当天就在表里，按公告日对齐要到 10-28 才看得见。走一遍：看核心指标与利润表 → 切单季 → 报告期对比加一期 →
// 拨服务与浏览器的时钟到公告前一天、公告当天（都看不见三季报）、第二天（看得见）。

const at = (text: string) => Date.parse(`${text}+08:00`)
const financials = (page: Page) => page.getByTestId('sd-financials')
const latest = (page: Page) => financials(page).getByTestId('fin-latest')
/** 利润表里「营业总收入」这一行第一期（最新一期）的数。 */
const firstRevenue = (page: Page) =>
  financials(page).locator('tr[data-field="revenue"] td').first().locator('.kc-fin-val')

test('财务：核心指标、累计与单季、报告期对比，按公告日对齐（公告当天看不见、次日才有）', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, {
    kind: 'symbolDetails',
    symbol: '605990.XSHG',
    width: 720,
    height: 1400,
    time: at('2026-10-26T20:00:00'),
  })

  // 公告前一天：最新是中报，三季报那一列不在。
  await expect(latest(page)).toContainText('2026 中报')
  await expect(latest(page)).toContainText('公告 2026-08-22')
  await expect(financials(page).getByTestId('fin-pit')).toContainText('截至 2026-10-26')
  await expect(financials(page).locator('th[data-period="2026-09-30"]')).toHaveCount(0)
  await expect(financials(page).locator('[data-metric="revenueYoy"] [data-slot="metric-value"]')).toHaveText(
    /^[+−]\d+\.\d{2}%$/,
  )

  // 切单季：中报的单季营收 = 中报累计 − 一季报，比累计小。
  const cumulative = Number((await firstRevenue(page).innerText()).replaceAll(',', ''))
  await financials(page).locator('.kc-fin-bar').getByText('单季', { exact: true }).click()
  await expect
    .poll(async () => Number((await firstRevenue(page).innerText()).replaceAll(',', '')))
    .toBeLessThan(cumulative)

  // 报告期对比：默认最新与去年同期两期，再加一期变三期，差额与变化率两列在。
  await financials(page).locator('.kc-fin-bar').getByText('报告期对比', { exact: true }).click()
  const compare = financials(page).locator('table.is-compare')
  await expect(compare.locator('thead th.kc-fin-col:not(.is-delta)')).toHaveCount(2)
  await financials(page).locator('.kc-fin-pick[data-period="2026-03-31"]').click()
  await expect(compare.locator('thead th.kc-fin-col:not(.is-delta)')).toHaveCount(3)
  await expect(compare.locator('thead')).toContainText('差额')
  await expect(compare.locator('thead')).toContainText('较 2025 中报')

  // 公告当天：三季报已经在表里（服务给了），按公告日对齐仍看不见，下面写「还没到生效日」。
  await setTime(page, at('2026-10-27T20:00:00'))
  await expect(financials(page).getByTestId('fin-pit')).toContainText('截至 2026-10-27')
  await expect(financials(page).getByTestId('fin-notes')).toContainText('另有 1 期已在表里、还没到生效日')
  await expect(latest(page)).toContainText('2026 中报')

  // 第二天：看得见三季报。
  await setTime(page, at('2026-10-28T10:00:00'))
  await expect(latest(page)).toContainText('2026 三季报')
  await expect(latest(page)).toContainText('公告 2026-10-27')
  await expect(financials(page).getByTestId('fin-notes')).toHaveCount(0)
  expect(errors).toEqual([])
})
