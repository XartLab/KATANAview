// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { openPanel } from './support'

// 回测的离场规则与价格口径（#3039）。行情是测试车道里的模拟 A 股：深主板 004998（2026-06-15 除权 10 送 3 派 5）、模拟 ETF 589990
//（沪市 589 段，在交易所的 20% 名单上）。日线、均线交叉示例策略（每次 1000 股）：
// 1. 回测设置里写止损 3%、最长持有 2 个交易日、滑点 2 跳：已平仓表有止损或到期，运行详情按原因汇总，规则表写着这次的规则；
// 2. 报告写「按不复权价回测」，点图上的复权开关（ADJ）后改成「按前复权价回测 · 最近一次因子 2026-06-15」（回测跟着重跑）；
// 3. ETF：印花税不收，涨跌幅 ±20%，滑点按 0.001 一跳。

// 示例的均线交叉每次买 1 股，A 股按 100 股取整后下不了单：照用户在策略属性里会做的那样，改成初始资金 10 万、每次 1000 股。
const example = JSON.parse(EXAMPLE_SCRIPTS.find((item) => item.id === 'ma-cross')!.script) as {
  strategy: Record<string, unknown>
}
const MA_CROSS = JSON.stringify({
  ...example,
  strategy: { ...example.strategy, initial_capital: 100_000, qty_type: 'fixed', qty_value: 1000 },
})

const spin = (scope: Locator, name: string) => scope.getByRole('spinbutton', { name })

async function setNumber(scope: Locator, name: string, value: string) {
  const box = spin(scope, name)
  await box.click()
  await box.fill(value)
  await box.press('Enter')
}

async function openDetails(report: Locator) {
  await report.getByRole('button', { name: '运行详情' }).click({ timeout: 60_000 })
  const details = report.getByRole('region', { name: '运行详情' })
  await details.getByRole('button', { name: '成本口径' }).click({ timeout: 60_000 })
  await expect(details.getByTestId('backtest-price-basis')).toBeVisible({ timeout: 60_000 })
  await details.getByRole('button', { name: '回测参数' }).click()
  return details
}

test('backtest-exits', async ({ page }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1280, height: 1100 })
  await openPanel(page, {
    kind: 'chart',
    symbol: '004998.XSHE',
    width: 1240,
    height: 420,
    settings: { timeframe: 'D' },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script: MA_CROSS, params: {} }],
    peer: { kind: 'backtest', symbol: null },
  })
  const report = page.locator('#pane2')
  const details = await openDetails(report)
  const basis = details.getByTestId('backtest-price-basis')
  await expect(basis).toHaveText('按不复权价回测', { timeout: 60_000 })

  const rules = details.getByRole('group', { name: '回测设置' })
  await setNumber(rules, '止损（持仓成本下方 %）', '3')
  await setNumber(rules, '最长持有几个交易日', '2')
  await setNumber(rules, '滑点（最小价位的跳数）', '2')

  // 交易列表：出场原因一列有止损或到期（最长持有 2 天，信号出场来不及的都按到期卖）。
  await report.getByRole('button', { name: '交易', exact: true }).click()
  const trades = report.getByRole('table', { name: /^已平仓 · \d+$/ })
  await expect(trades.getByRole('columnheader').nth(8)).toHaveText('出场原因', { timeout: 30_000 })
  await expect(trades.getByRole('cell', { name: /到期|止损/ }).first()).toBeVisible({ timeout: 30_000 })

  // 运行详情按原因汇总，规则表写着这次的离场规则与滑点。
  const reasons = details.getByRole('table', { name: '出场原因' })
  await expect(reasons.getByRole('row', { name: /^到期/ })).toBeVisible()
  const held = await reasons.getByRole('row', { name: /^到期/ }).getByRole('cell').nth(1).textContent()
  expect(Number(held)).toBeGreaterThan(0)
  const table = details.getByRole('table', { name: '成交约束' })
  await expect(table.getByRole('row', { name: /^止损/ })).toContainText('3%')
  await expect(table.getByRole('row', { name: /^最长持有/ })).toContainText('2 个交易日')
  await expect(table.getByRole('row', { name: /^滑点/ })).toContainText('2 跳 × 0.01')
  await expect(table.getByRole('row', { name: /^价格口径/ })).toContainText('按不复权价回测')

  // 切复权：回测跟着重跑，口径写成前复权与最近一次因子日期。
  await page.getByRole('button', { name: '复权', exact: true }).click()
  await expect(basis).toHaveText('按前复权价回测 · 最近一次因子 2026-06-15', { timeout: 30_000 })
  await expect(table.getByRole('row', { name: /^价格口径/ })).toContainText('按前复权价回测')
})

test('backtest-exits-etf', async ({ page }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1280, height: 1100 })
  await openPanel(page, {
    kind: 'chart',
    symbol: '589990.XSHG',
    width: 1240,
    height: 420,
    settings: { timeframe: 'D' },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script: MA_CROSS, params: {} }],
    peer: { kind: 'backtest', symbol: null, settings: { stopLoss: 3 } },
  })
  const report = page.locator('#pane2')
  const details = await openDetails(report)
  await setNumber(details, '滑点（最小价位的跳数）', '1')
  const table = details.getByRole('table', { name: '成交约束' })
  await expect(table.getByRole('row', { name: /^印花税/ })).toContainText('不收')
  await expect(table.getByRole('row', { name: /^涨跌幅/ })).toContainText('±20%')
  await expect(table.getByRole('row', { name: /^滑点/ })).toContainText('1 跳 × 0.001')
})
