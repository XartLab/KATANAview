// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'

// Pine 策略的保证金与亏光（docs/architecture/adr/0066-pine-margin-and-ruin.md）：
// 1. 不查保证金、仓位开到本金的 1000 倍：权益很快亏光，报告写第几根亏光、之后没再开仓，回撤停在 100%，交易列表的出场原因是「本金亏光」；
// 2. 5 倍杠杆、每次开本金的 500%：价格一动就被强平，交易与运行详情的出场原因都写 Margin call，规则表写着多空各 20%。

const pine = (margin: string, size: number) => `//@version=6
strategy("保证金样例", overlay = true, initial_capital = 1000, default_qty_type = strategy.percent_of_equity, default_qty_value = ${size}, ${margin})
if strategy.position_size == 0
    strategy.entry("L", bar_index % 2 == 0 ? strategy.long : strategy.short)`

test('backtest-pine-margin', async ({ page, rig: _rig }) => {
  test.setTimeout(180_000)
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /回测时间序列动量|并回测/ }).click()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(pine('margin_long = 0, margin_short = 0', 100_000))
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  const active = report.locator('.kc-tester-tabs').getByRole('button', { pressed: true })
  await expect(active).toContainText('保证金样例', { timeout: 60_000 })

  const ruined = report.locator('[data-ruined]')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(ruined).toContainText('亏光强平，不再开仓', { timeout: 60_000 })
  await expect(ruined).toContainText(/^第 \d+ 根（/)
  await expect(report.locator('[data-metric="finalEquity"]')).toContainText('-100.00%')
  await expect(report.locator('[data-metric="maxDrawdown"]')).toContainText('最大回撤率 -100.00%')
  const trades = report.getByRole('button', { name: /^交易 \d+$/ })
  const closed = report.getByRole('table', { name: /^已平仓 · [1-9]\d*$/ })
  await trades.click()
  await expect(closed.getByRole('cell', { name: '本金亏光', exact: true })).toBeVisible()
  await report.getByRole('button', { name: '概览', exact: true }).click()

  await editor.fill(pine('margin_long = 20, margin_short = 20', 500))
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-key="net"]')).toBeVisible({ timeout: 60_000 })
  await trades.click()

  const call = closed.getByRole('cell', { name: 'Margin call', exact: true }).first()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(call).toBeVisible({ timeout: 60_000 })
  await report.getByRole('button', { name: '概览', exact: true }).click()
  await expect(report.locator('[data-key="net"]')).toBeVisible()
  await expect(ruined).toHaveCount(0)
  await report.getByRole('button', { name: '运行详情' }).click()
  const details = report.getByRole('region', { name: '运行详情' })
  await expect(details.getByRole('table', { name: '出场原因' })).toContainText('Margin call')
  const rules = details.getByRole('table', { name: '成交约束' })
  await expect(rules.getByText('多 20% · 空 20%（脚本写的）')).toBeVisible()
})
