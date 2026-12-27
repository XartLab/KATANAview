// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'

// Pine 策略的保证金与亏光（docs/architecture/adr/0066-pine-margin-and-ruin.md）：
// 1. 不查保证金、仓位开到本金的 1000 倍：权益很快亏光，报告写第几根亏光、之后没再开仓，回撤停在 100%，交易列表的出场原因是「本金亏光」；
// 2. 5 倍杠杆、每次开本金的 500%：价格一动就被强平，交易列表与「成交约束」页写 Margin call，规则表写着多空各 20%。

const pine = (margin: string, size: number) => `//@version=6
strategy("保证金样例", overlay = true, initial_capital = 1000, default_qty_type = strategy.percent_of_equity, default_qty_value = ${size}, ${margin})
if strategy.position_size == 0
    strategy.entry("L", bar_index % 2 == 0 ? strategy.long : strategy.short)`

test('backtest-pine-margin', async ({ page, rig: _rig }) => {
  test.setTimeout(180_000)
  await openApp(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '量化研究' }).click()
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /并回测/ }).click()
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(pine('margin_long = 0, margin_short = 0', 100_000))
  await page.getByRole('toolbar', { name: '脚本编辑器' }).getByRole('button', { name: '运行', exact: true }).click()
  await expect(report.getByRole('combobox').first()).toContainText('保证金样例', { timeout: 60_000 })

  const ruined = report.locator('[data-ruined]')
  await expect(ruined).toContainText('亏光强平，之后没再开仓', { timeout: 60_000 })
  await expect(ruined).toContainText(/^第 \d+ 根（/)
  await expect(report.locator('[data-metric="finalEquity"]')).toContainText('-100.00%')
  await expect(report.locator('[data-metric="maxDrawdown"]')).toContainText('最大回撤率 -100.00%')
  await report.getByRole('button', { name: '交易列表' }).click()
  await expect(report.getByRole('grid', { name: '交易列表' })).toContainText('本金亏光')

  await editor.fill(pine('margin_long = 20, margin_short = 20', 500))
  await page.getByRole('toolbar', { name: '脚本编辑器' }).getByRole('button', { name: '运行', exact: true }).click()
  await expect(report.locator('[data-stat="net"]')).toBeVisible({ timeout: 60_000 })
  await report.getByRole('button', { name: '交易列表' }).click()

  await expect(report.getByRole('grid', { name: '交易列表' })).toContainText('Margin call', { timeout: 60_000 })
  await expect(ruined).toHaveCount(0)
  await report.getByRole('button', { name: '成交约束' }).click()
  await expect(report.getByRole('table', { name: '出场原因' })).toContainText('Margin call')
  await expect(report.getByText('多 20% · 空 20%（脚本写的）')).toBeVisible()
})
