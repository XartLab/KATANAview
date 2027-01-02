// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { backtestSpan, FIXED_TIME, openPanel, SIM1 } from './support'

// 选参数的结论站得住（#1105）：优化表里整段的数跟用回图上以后逐项相同；拿这组参数换一段没参与挑选的历史再验，
// 两段并排，跟挑选用过的重叠不给跑；几次回测存下来并排比，成本不同标出来；存在浏览器本地。

const MA_CROSS = EXAMPLE_SCRIPTS.find((item) => item.id === 'ma-cross')!.script

async function setNumber(scope: Locator, name: string, value: string) {
  const box = scope.getByRole('spinbutton', { name, exact: true })
  await box.fill(value)
  await box.press('Enter')
}

async function openReport(page: Page, width: number, script = MA_CROSS) {
  await page.setViewportSize({ width: 1280, height: 1500 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width,
    height: 700,
    settings: { timeframe: 'M1', ...backtestSpan(SIM1, 'M1', FIXED_TIME - 500 * 60_000, FIXED_TIME - 60_000) },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script, params: {} }],
    peer: { kind: 'backtest', symbol: null },
  })
  const report = page.locator('#pane2')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  return report
}

async function openCostDetails(report: Locator) {
  await report.getByRole('button', { name: '运行详情' }).click()
  const details = report.getByRole('region', { name: '运行详情' })
  await details.getByRole('button', { name: '成本口径' }).click()
  return details
}

const cells = async (row: Locator) => (await row.innerText()).split(/\s*\n\s*/)

test('优化里改了成本，用回图上净收益、回撤、笔数逐项相同；换一段再验', async ({ page }) => {
  test.setTimeout(150_000)
  const report = await openReport(page, 1240)
  await report.locator('[data-active="true"]').getByRole('button', { name: '策略菜单' }).click()
  await page.getByRole('menuitem', { name: '参数优化' }).click()
  await setNumber(report, '手续费，每笔成交额的百分比', '0.02')
  await setNumber(report, '滑点（最小价位的跳数）', '1')
  const ranges = report.getByRole('group', { name: '参数范围' })
  await setNumber(ranges, '快线长度 从', '3')
  await setNumber(ranges, '快线长度 到', '3')
  await setNumber(ranges, '慢线长度 从', '8')
  await setNumber(ranges, '慢线长度 到', '8')
  await report.getByRole('button', { name: '开始优化' }).click({ timeout: 30_000 })
  const sides = report.getByRole('table', { name: '样本内外对比' })
  const whole = sides.getByRole('row').filter({ hasText: '用回图上就是这个数' })
  await expect(whole).toBeVisible({ timeout: 60_000 })
  const [, profit, rate, drawdown, , , , trades] = await cells(whole)

  // 换一段再验：一点就跑，日期在挑选那段之前，成本写明。
  const sent = page.waitForRequest('**/research/backtest')
  await report.getByRole('button', { name: '换一段再验' }).click()
  expect((await sent).postDataJSON()).toMatchObject({ strategy: { commission_percent: 0.02, slippage_ticks: 1 } })
  const proof = report.getByRole('region', { name: '换一段再验' })
  await expect(proof.getByTestId('proof-verdict')).toBeVisible({ timeout: 60_000 })
  await expect(proof.getByTestId('proof-costs')).toContainText('手续费每笔成交 0.02% · 滑点 1 跳')
  const rows = proof.getByRole('table', { name: '两段对比' }).getByRole('row')
  const before = await cells(rows.filter({ hasText: '挑参数那段' }))
  expect([before[1], before[3], before[4]]).toEqual([rate, drawdown, trades])
  await expect(proof.getByTestId('leverage')).toHaveCount(2)
  await expect(rows.filter({ hasText: '差多少' })).toContainText('个点')
  await expect(proof.locator('path[data-line]')).toHaveCount(2)

  // 自己选日期：跟挑选用过的重叠就不给跑。
  await proof.getByRole('button', { name: '自己选日期' }).click()
  await expect(proof.getByRole('alert')).toContainText('跟挑参数用过的')
  await expect(proof.getByRole('button', { name: '按这段验' })).toBeDisabled()
  for (const name of ['回测起的日期', '回测止的日期']) {
    await proof.getByRole('group', { name }).getByRole('spinbutton').nth(2).click()
    await page.keyboard.type('05')
  }
  await proof.getByRole('button', { name: '按这段验' }).click()
  await expect(proof.getByTestId('proof-span')).toContainText('2026-10-05 00:00 至 2026-10-05 23:59')
  await expect(proof.getByTestId('proof-verdict')).toBeVisible({ timeout: 60_000 })

  await report.getByRole('button', { name: '用这组参数' }).click()
  await expect(report.getByRole('button', { name: '图上正用着这组' })).toBeVisible({ timeout: 30_000 })
  await report.getByRole('button', { name: '运行详情' }).click()
  await report.getByRole('button', { name: '已存对比 0', exact: true }).click()
  const now = report.getByRole('table', { name: '几份回测并排' })
  for (const [id, text] of [
    ['rate', rate],
    ['profit', profit],
    ['dd', drawdown],
    ['trades', trades],
  ] as const)
    await expect(now.locator(`[data-row="${id}"] [role="cell"]`)).toHaveText(text!)
})

test('存下来比：窄栏里两份并排、曲线叠着，成本不同标出来；存在浏览器本地', async ({ page }) => {
  test.setTimeout(120_000)
  const report = await openReport(page, 575)
  // 示例策略一次买权益的 100%：一倍，不提醒。
  const details = await openCostDetails(report)
  const leverage = details.getByTestId('leverage')
  await expect(leverage).toHaveText('平均杠杆 1.0 倍，最高 1.0 倍')
  await expect(leverage).toHaveAttribute('data-borrowed', 'false')
  const keep = details.getByRole('button', { name: '存下来比' })
  await keep.click()
  await expect(details.getByRole('button', { name: '已存下' })).toBeDisabled()
  await details.getByRole('button', { name: '回测参数' }).click()
  await setNumber(details, '手续费，每笔成交额的百分比', '0.1')
  await expect(keep).toBeEnabled({ timeout: 30_000 })
  await details.getByRole('button', { name: '已存对比 1', exact: true }).click()
  const sides = report.getByRole('table', { name: '几份回测并排' })
  await expect(sides.getByRole('columnheader')).toHaveCount(3)
  await expect(sides.locator('[data-row="costs"]')).toContainText('成本 · 不同')
  await expect(sides.locator('[data-row="span"]')).not.toContainText('不同')
  await expect(report.getByTestId('kept-differs')).toHaveText('成本不一样，收益不能直接比。')
  await expect(report.locator('.kc-bt-curves path[data-line]')).toHaveCount(2)
  // 窄栏不横着滚。
  await expect
    .poll(() => report.locator('.kc-backtest').evaluate((box) => box.scrollWidth - box.clientWidth))
    .toBeLessThanOrEqual(0)
  const kept = report.getByRole('group', { name: '比哪几份' })
  await kept.getByRole('checkbox').last().click()
  await expect(report.locator('.kc-bt-curves path[data-line]')).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('katana.backtest.kept')!).length)).toBe(1)
  await kept.getByRole('button', { name: /^删掉/ }).click()
  await expect(kept.getByRole('checkbox')).toHaveCount(1)
})

test('杠杆开得大：写明几倍，亏光的日子写出来，回撤停在 100%', async ({ page }) => {
  test.setTimeout(120_000)
  const own = JSON.parse(MA_CROSS)
  own.strategy = { ...own.strategy, qty_type: 'fixed', qty_value: 20_000 }
  const report = await openReport(page, 575, JSON.stringify(own))
  const details = await openCostDetails(report)
  await expect(details.getByTestId('leverage')).toHaveAttribute('data-borrowed', 'true')
  await expect(report.locator('[data-ruined]')).toContainText('亏光强平，不再开仓')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toContainText('-100.00%')
  await expect(report.locator('[data-metric="maxDrawdown"]')).toContainText('最大回撤率 -100.00%')
  await details.getByRole('button', { name: '已存对比 0', exact: true }).click()
  const sides = report.getByRole('table', { name: '几份回测并排' })
  await expect(sides.locator('[data-row="ruined"]')).toContainText('亏光，之后没再开仓')
  await expect(sides.locator('[data-row="leverage"] [data-borrowed="true"]')).toBeVisible()
})
