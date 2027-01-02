// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { backtestSpan, FIXED_TIME, openPanel, SIM1 } from './support'

// 参数优化（#1105，决策记录 0065）。测试车道里的模拟行情，均线交叉示例策略：
// 1. 选范围 → 优化 → 热力图点一格换一组 → 点一行看完整报告 → 用这组参数：图上重跑后的期末权益跟刚看的那份报告一字不差；
//    成本跟图上那份是同一套：在优化页填手续费，图上那份跟着重跑，旧结果标过期；
// 2. 大网格跑到一半取消：立刻停，已经跑完的留着，马上能再开一次；超过上限不给开始。

const MA_CROSS = EXAMPLE_SCRIPTS.find((item) => item.id === 'ma-cross')!.script

async function setNumber(scope: Locator, name: string, value: string) {
  const box = scope.getByRole('spinbutton', { name, exact: true })
  await box.click()
  await box.fill(value)
  await box.press('Enter')
}

async function openReport(page: Page) {
  await page.setViewportSize({ width: 1280, height: 1500 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1240,
    height: 700,
    settings: { timeframe: 'M1', ...backtestSpan(SIM1, 'M1', FIXED_TIME - 500 * 60_000, FIXED_TIME - 60_000) },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script: MA_CROSS, params: {} }],
    peer: { kind: 'backtest', symbol: null },
  })
  const report = page.locator('#pane2')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  return report
}

async function showOptimizer(report: Locator) {
  await report.locator('[data-active="true"]').getByRole('button', { name: '策略菜单' }).click()
  await report.page().getByRole('menuitem', { name: '参数优化' }).click()
  await expect(report.getByRole('region', { name: '运行详情' })).toBeHidden()
}

async function openOptimizer(page: Page) {
  const report = await openReport(page)
  await showOptimizer(report)
  return report
}

const finalEquity = (report: Locator) => report.locator('[data-metric="finalEquity"]')

test('backtest-optimize', async ({ page }) => {
  test.setTimeout(150_000)
  const report = await openOptimizer(page)
  const ranges = report.getByRole('group', { name: '参数范围' })
  await setNumber(ranges, '快线长度 从', '1')
  await setNumber(ranges, '快线长度 到', '3')
  await setNumber(ranges, '快线长度 步长', '1')
  await setNumber(ranges, '慢线长度 从', '4')
  await setNumber(ranges, '慢线长度 到', '8')
  await setNumber(ranges, '慢线长度 步长', '2')
  await expect(report.getByTestId('optimize-count')).toContainText(/9 组 · 约 \d+ 秒/)
  await expect(report.getByText('没算手续费 · 没算滑点 · 没算资金费')).toBeVisible()

  await report.getByRole('button', { name: '开始优化' }).click()
  await expect(report.getByRole('group', { name: '参数优化进度' })).toContainText('优化完成', { timeout: 60_000 })
  await expect(report.getByRole('group', { name: '参数优化进度' })).toContainText('9 / 9')
  await expect(report.getByTestId('optimize-tried')).toContainText('试了 9 组')
  await expect(report.getByTestId('optimize-around')).toContainText(/邻近 [3-8] 组，\d 赚钱/)
  const table = report.getByRole('grid', { name: '优化结果' })
  await expect(table.locator('[data-row]')).toHaveCount(9)

  // 模拟行情只有 500 根，均线取得很短，样本内才有 30 笔以上，热力图才画。
  // 样本外不给排序。
  await table.getByRole('button', { name: '样本外收益' }).click()
  await expect(report.getByText('样本外只核对，不排序')).toBeVisible()

  // 热力图：点一格，上面换成那一组。
  const cells = report.locator('[data-slot="param-surface-cell"]')
  await expect(cells).toHaveCount(9)
  await cells.and(report.locator(':not([data-best])')).first().click()
  await expect(report.getByRole('region', { name: '选中的一组' })).toBeVisible()
  await report.getByRole('button', { name: '看最好的一组' }).click()
  await expect(report.getByRole('region', { name: '最好的一组' })).toBeVisible()

  // 结果写明用的是哪段行情。计入手续费再跑：每一组都变差。
  await expect(report.getByTestId('optimize-span')).toContainText('共 500 根')
  const dearer = report.getByRole('region', { name: '最好的一组' }).getByRole('row').nth(1)
  const cheap = await dearer.innerText()
  await setNumber(report, '手续费，每笔成交额的百分比', '0.1')
  await expect(report.getByText('手续费每笔成交 0.1%')).toBeVisible()
  await expect(report.getByText('设置已改，下面是旧结果')).toBeVisible()
  await report.getByRole('button', { name: '开始优化' }).click()
  await expect(report.getByTestId('optimize-tried')).toContainText('累计 18 组', { timeout: 60_000 })
  await expect(report.getByText('设置已改，下面是旧结果')).toBeHidden()
  await expect(dearer).not.toHaveText(cheap, { useInnerText: true })
  await table.locator('[data-row]').nth(3).click()
  await expect(report.getByText('手续费每笔成交 0.1% · 没算滑点 · 没算资金费')).toBeVisible()
  await expect(report.getByText('跟图上那份报告按同一套成本算')).toBeVisible()
  await expect(finalEquity(report)).toBeVisible({ timeout: 30_000 })
  const previewNet = Number(await report.locator('[data-key="net"] .k-keystats-value').innerText())
  await report.getByRole('button', { name: '这一组的策略菜单' }).click()
  await page.getByRole('menuitem', { name: '止损止盈试算' }).click()
  const actual = report
    .locator('[data-trial=compare]')
    .getByRole('row', { name: /^净盈亏/ })
    .getByRole('cell')
    .nth(1)
  await expect(actual).toBeVisible()
  expect(Number(await actual.innerText())).toBe(previewNet)
  await report.getByRole('button', { name: '返回优化结果' }).click()
  await report.getByRole('button', { name: '看最好的一组' }).click()
  await setNumber(report, '手续费，每笔成交额的百分比', '0')
  await report.getByRole('button', { name: '开始优化' }).click()
  await expect(report.getByTestId('optimize-tried')).toContainText('累计 27 组', { timeout: 60_000 })
  await expect(dearer).toHaveText(cheap, { useInnerText: true })

  // 点一行看完整报告，再用回图上。
  await table.locator('[data-row]').nth(3).click()
  const chosen = report.getByRole('group', { name: '这一组参数' })
  await expect(chosen).toContainText(/快线长度 [123] · 慢线长度 [468]/)
  await expect(finalEquity(report)).toBeVisible({ timeout: 30_000 })
  const expected = await finalEquity(report).innerText()
  const [fast, slow] = (await chosen.innerText()).match(/快线长度 (\d+) · 慢线长度 (\d+)/)!.slice(1)
  await chosen.getByRole('button', { name: '用这组参数' }).click()
  await expect(chosen.getByRole('button', { name: '图上正用着这组' })).toBeVisible({ timeout: 30_000 })
  await chosen.getByRole('button', { name: '返回优化结果' }).click()
  await expect(table.locator('[data-row]')).toHaveCount(9)
  await report.getByRole('button', { name: '概览', exact: true }).click()
  await expect(finalEquity(report)).toHaveText(expected, { useInnerText: true })

  // 收费的时候也一样：图上那份报告跟优化里同一组参数的报告一个数。
  await report.getByRole('button', { name: '运行详情' }).click()
  await report.getByRole('button', { name: '成本口径' }).click()
  await report.getByRole('button', { name: '回测参数' }).click()
  await setNumber(report, '手续费，每笔成交额的百分比', '0.1')
  await expect(report.locator('[data-costs]')).toContainText('手续费每笔成交 0.1%')
  await expect(finalEquity(report)).not.toHaveText(expected, { useInnerText: true })
  const charged = await finalEquity(report).innerText()
  await showOptimizer(report)
  await report.getByRole('button', { name: '开始优化' }).click()
  await expect(report.getByTestId('optimize-tried')).toContainText('累计 36 组', { timeout: 60_000 })
  const same = table
    .locator('[data-row]')
    .filter({ has: page.locator('[data-col="p:fast"]').getByText(fast!, { exact: true }) })
    .filter({ has: page.locator('[data-col="p:slow"]').getByText(slow!, { exact: true }) })
  await same.click()
  await expect(finalEquity(report)).toHaveText(charged, { useInnerText: true, timeout: 30_000 })
})

const compareOf = (report: Locator) => report.getByRole('region', { name: '跟上一次比' })
/** 「净盈亏 a → b」里的两个数。 */
const netOf = async (report: Locator) =>
  (await compareOf(report).locator('[data-figure="net"]').innerText()).match(/[+-]?\d+\.\d+/g)!.slice(0, 2)

test('用这组参数以后跟上一次比，能切回去', async ({ page }) => {
  test.setTimeout(120_000)
  const report = await openReport(page)
  const equity = finalEquity(report)
  await report.getByRole('button', { name: '运行详情' }).click()
  const first = await equity.innerText()
  await expect(report.getByRole('button', { name: '跟上一次比', exact: true })).toHaveCount(0)
  await expect(compareOf(report)).toHaveCount(0)

  await showOptimizer(report)
  const ranges = report.getByRole('group', { name: '参数范围' })
  for (const [name, value] of [
    ['快线长度', '3'],
    ['慢线长度', '8'],
  ] as const)
    for (const field of ['从', '到']) {
      const box = ranges.getByRole('spinbutton', { name: `${name} ${field}`, exact: true })
      await box.fill(value)
      await box.press('Enter')
    }
  await report.getByRole('button', { name: '开始优化' }).click()
  await report.getByRole('button', { name: '用这组参数' }).click({ timeout: 60_000 })
  await expect(report.getByRole('button', { name: '图上正用着这组' })).toBeVisible({ timeout: 30_000 })
  await report.getByRole('button', { name: '概览', exact: true }).click()

  await report.getByRole('button', { name: '运行详情' }).click()
  await report.getByRole('button', { name: '跟上一次比', exact: true }).click()
  const compare = compareOf(report)
  await expect(compare.locator('[data-changes]')).toHaveText(/快线长度 \d+ → 3 · 慢线长度 \d+ → 8/)
  await expect(compare.locator('[data-figure="net"]')).toBeVisible({ timeout: 30_000 })
  const [was, now] = await netOf(report)
  expect(was).not.toBe(now)
  const second = await equity.innerText()
  expect(second).not.toBe(first)
  await report.getByRole('button', { name: '权益图设置' }).click()
  await page.getByRole('button', { name: '上一次', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(report.locator('.kc-eq-ref[data-reference="before"]')).toHaveCount(1)

  // 切回去：数字跟改之前一字不差，这时对照的是刚才那组。
  await compare.getByRole('button', { name: '切回上一次' }).click()
  await expect(equity).toHaveText(first, { useInnerText: true, timeout: 30_000 })
  await expect.poll(() => netOf(report), { timeout: 30_000 }).toEqual([now, was])
  await compare.getByRole('button', { name: '不比了' }).click()
  await expect(compare).toHaveCount(0)
  await expect(report.locator('.kc-eq-ref[data-reference="before"]')).toHaveCount(0)
  await expect(equity).toHaveText(first, { useInnerText: true })
})

test('改了成本，图上重算完之前不给开始优化，也不给用参数；算完就能点', async ({ page }) => {
  test.setTimeout(120_000)
  const report = await openOptimizer(page)
  const ranges = report.getByRole('group', { name: '参数范围' })
  for (const [name, value] of [
    ['快线长度', '3'],
    ['慢线长度', '8'],
  ] as const)
    for (const field of ['从', '到']) await setNumber(ranges, `${name} ${field}`, value)
  const start = report.getByRole('button', { name: '开始优化' })
  await start.click()
  const use = report.getByRole('button', { name: '用这组参数' })
  await expect(use).toBeEnabled({ timeout: 60_000 })

  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/research/backtest', async (route) => {
    await held
    await route.continue()
  })
  await setNumber(report, '手续费，每笔成交额的百分比', '0.1')
  const busy = report.getByRole('button', { name: '正在重算', exact: true })
  await expect(busy.first()).toBeDisabled()
  await expect(start).toHaveCount(0)
  await expect(use).toHaveCount(0)
  release()
  await expect(start).toBeEnabled({ timeout: 30_000 })
  await expect(use).toBeEnabled()
  await expect(busy).toHaveCount(0)
  const sent = page.waitForRequest('**/research/optimize')
  await start.click()
  expect((await sent).postDataJSON()).toMatchObject({ strategy: { commission_percent: 0.1 } })
})

test('backtest-optimize-cancel', async ({ page }) => {
  test.setTimeout(150_000)
  const report = await openOptimizer(page)
  const ranges = report.getByRole('group', { name: '参数范围' })
  const start = report.getByRole('button', { name: '开始优化' })
  await setNumber(ranges, '快线长度 从', '1')
  await setNumber(ranges, '快线长度 到', '100')
  await setNumber(ranges, '快线长度 步长', '1')
  await setNumber(ranges, '慢线长度 从', '1')
  await setNumber(ranges, '慢线长度 到', '100')
  await setNumber(ranges, '慢线长度 步长', '1')
  await expect(report.getByTestId('optimize-count')).toContainText('10000 组，超上限 1000')
  await expect(start).toBeDisabled()
  await setNumber(ranges, '慢线长度 到', '10')
  await start.click()
  const progress = report.getByRole('group', { name: '参数优化进度' })
  await progress.getByRole('button', { name: '取消' }).click()
  await expect(progress).toContainText('已取消', { timeout: 1000 })
  const stopped = await progress.getByText(/ \/ 1000/).innerText()
  expect(Number(stopped.split('/')[0])).toBeLessThan(1000)

  await setNumber(ranges, '快线长度 到', '2')
  await start.click()
  await expect(progress).toContainText('优化完成', { timeout: 20_000 })
  await expect(progress).toContainText('20 / 20')
})

const PINE_MA_HEADER = [
  'strategy("均线交叉 Pine"',
  'overlay = true',
  'initial_capital = 10000',
  'default_qty_type = strategy.percent_of_equity',
  'default_qty_value = 100',
  'commission_type = strategy.commission.percent',
  'commission_value = 0)',
].join(', ')

const PINE_MA_CROSS = `//@version=6
${PINE_MA_HEADER}
fast = input.int(9, "Fast length", minval = 1, maxval = 500)
slow = input.int(21, "Slow length", minval = 1, maxval = 500)
f = ta.ema(close, fast)
s = ta.ema(close, slow)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.close("L")`

test('backtest-optimize-pine', async ({ page }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1280, height: 1500 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1240,
    height: 700,
    settings: { timeframe: 'M1', ...backtestSpan(SIM1, 'M1', FIXED_TIME - 500 * 60_000, FIXED_TIME - 60_000) },
    layers: [{ id: 'l1', ref: 'pine', hidden: false, script: PINE_MA_CROSS, params: {} }],
    peer: { kind: 'backtest', symbol: null },
  })
  const report = page.locator('#pane2')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(finalEquity(report)).toBeVisible({ timeout: 60_000 })
  await showOptimizer(report)

  const ranges = report.getByRole('group', { name: '参数范围' })
  await setNumber(ranges, '快线长度 从', '1')
  await setNumber(ranges, '快线长度 到', '3')
  await setNumber(ranges, '快线长度 步长', '1')
  await setNumber(ranges, '慢线长度 从', '4')
  await setNumber(ranges, '慢线长度 到', '8')
  await setNumber(ranges, '慢线长度 步长', '2')
  await expect(report.getByTestId('optimize-count')).toContainText(/9 组 · 约 \d+ 秒/, { timeout: 60_000 })

  await report.getByRole('button', { name: '开始优化' }).click()
  await expect(report.getByRole('group', { name: '参数优化进度' })).toContainText('优化完成', { timeout: 60_000 })
  await expect(report.getByRole('group', { name: '参数优化进度' })).toContainText('9 / 9')
  await expect(report.getByTestId('optimize-tried')).toContainText('试了 9 组')
  await expect(report.getByTestId('optimize-around')).toContainText(/邻近 [3-8] 组，\d 赚钱/)
  const table = report.getByRole('grid', { name: '优化结果' })
  await expect(table.locator('[data-row]')).toHaveCount(9)

  // 样本外不给排序
  await table.getByRole('button', { name: '样本外收益' }).click()
  await expect(report.getByText('样本外只核对，不排序')).toBeVisible()

  // 热力图：点一格换一组，再切回最好的一组
  const cells = report.locator('[data-slot="param-surface-cell"]')
  await expect(cells).toHaveCount(9)
  await cells.and(report.locator(':not([data-best])')).first().click()
  await expect(report.getByRole('region', { name: '选中的一组' })).toBeVisible()
  await report.getByRole('button', { name: '看最好的一组' }).click()
  await expect(report.getByRole('region', { name: '最好的一组' })).toBeVisible()

  // 改手续费：标旧结果，重跑累计 18 组且最好那组数字变化
  const topRow = report.getByRole('region', { name: '最好的一组' }).getByRole('row').nth(1)
  const cheap = await topRow.innerText()
  await setNumber(report, '手续费，每笔成交额的百分比', '0.1')
  await expect(report.getByText('手续费每笔成交 0.1%')).toBeVisible()
  await expect(report.getByText('设置已改，下面是旧结果')).toBeVisible()
  await report.getByRole('button', { name: '开始优化' }).click()
  await expect(report.getByTestId('optimize-tried')).toContainText('累计 18 组', { timeout: 60_000 })
  await expect(report.getByText('设置已改，下面是旧结果')).toBeHidden()
  await expect(topRow).not.toHaveText(cheap, { useInnerText: true })

  // 点一行看完整报告，再用回图上，期末权益一字不差
  await table.locator('[data-row]').nth(3).click()
  const chosen = report.getByRole('group', { name: '这一组参数' })
  await expect(chosen).toContainText(/快线长度 [123] · 慢线长度 [468]/)
  await expect(finalEquity(report)).toBeVisible({ timeout: 30_000 })
  const expected = await finalEquity(report).innerText()
  await chosen.getByRole('button', { name: '用这组参数' }).click()
  await expect(chosen.getByRole('button', { name: '图上正用着这组' })).toBeVisible({ timeout: 30_000 })
  await chosen.getByRole('button', { name: '返回优化结果' }).click()
  await report.getByRole('button', { name: '概览', exact: true }).click()
  await expect(finalEquity(report)).toHaveText(expected, { useInnerText: true, timeout: 30_000 })
})
