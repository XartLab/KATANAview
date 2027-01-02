// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { openPanel } from './support'

// 回测报告的「止损止盈」页（照 TradesViz 的 Stop Loss / Profit Target Simulator）：行情是测试车道里的模拟 A 股 004998，日线，均线交叉示例策略。
// 1. 止损止盈都关：试算等于实际（逐项相同），头条写明跟报告的已平仓净盈亏一样；
// 2. 输入止损 0.5%：被止损平掉的笔数 > 0，试算净盈亏变了，头条改写成「试算比实际好/差」；
// 3. 点格子：整页换成那一组，出现「回到你的设置」，点它回来。
// 数值与报告的对账在 packages/market/src/backtest-exit-trial.test.ts（关掉止损止盈时合计等于报告）。

const example = JSON.parse(EXAMPLE_SCRIPTS.find((item) => item.id === 'ma-cross')!.script) as {
  strategy: Record<string, unknown>
}
const MA_CROSS = JSON.stringify({
  ...example,
  strategy: { ...example.strategy, initial_capital: 100_000, qty_type: 'fixed', qty_value: 1000 },
})

const cells = (table: Locator, row: string) => table.getByRole('row', { name: new RegExp(`^${row}`) }).getByRole('cell')

test('backtest-exit-trial', async ({ page }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1280, height: 1400 })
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
  const net = report.locator('[data-key="net"] .k-keystats-value')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(net).toBeVisible({ timeout: 60_000 })
  const total = Number(await net.innerText())
  const details = report.getByRole('button', { name: '运行详情' })
  await details.click()
  await report.getByRole('button', { name: '成本口径', exact: true }).click()
  await expect(report.getByTestId('backtest-price-basis')).toBeVisible()
  await details.click()
  const menu = report.getByRole('button', { name: '策略菜单' })
  await menu.click()
  await page.getByRole('menuitem', { name: '止损止盈试算' }).click()
  const view = report.locator('[data-trial=exits]')
  await expect(view.locator('[data-trial=headline]')).toContainText('没设止损止盈')

  const compare = view.locator('[data-trial=compare]')
  // 第 0 格是行名。
  const actual = await cells(compare, '净盈亏').nth(1).innerText()
  await expect(cells(compare, '净盈亏').nth(2)).toHaveText(actual)
  expect(Number(actual)).toBe(total)
  const changed = view.locator('[data-trial=changed]')
  await expect(cells(changed, '止损平掉').nth(1)).toHaveText('0')

  // 拖不动的是线，改的是数：输入止损 0.5%，被打掉的笔数不为 0。
  const stop = view.getByRole('spinbutton', { name: '止损（进场价下方 %）' })
  await stop.click()
  await stop.fill('0.5')
  await stop.press('Enter')
  await expect(view.locator('[data-trial=headline]')).toContainText('试算比实际')
  await expect(cells(changed, '止损平掉').nth(1)).not.toHaveText('0')
  await expect(cells(compare, '净盈亏').nth(2)).not.toHaveText(actual)

  // 点格子：换成那一组；回到你的设置。
  await view.locator('[data-trial=grid] [role=gridcell]').first().click()
  await expect(view.getByText('回到你的设置')).toBeVisible()
  await view.getByRole('button', { name: '回到你的设置' }).click()
  await expect(view.getByText('回到你的设置')).toHaveCount(0)

  await menu.click()
  await page.getByRole('menuitem', { name: '蒙特卡洛' }).click()
  const luck = report.locator('[data-trial=luck]')
  const mc = luck.locator('[data-trial=mc]')
  await expect(mc).toHaveAttribute('data-mc-pending', 'false')
  await mc.getByRole('img').hover()
  await expect(mc.locator('[data-plot-read]')).toContainText(/低于 .*% · 等于 .*% · 高于 .*%/)

  // 记录每次可见的标题和曲线，避免只查重算完成后的最后一帧。
  const changes = await mc.evaluateHandle((panel) => {
    const read = () => ({
      title: panel.querySelector('svg')?.getAttribute('aria-label'),
      curve: panel.querySelector('path[data-line=mc]')?.getAttribute('d'),
      pending: panel.getAttribute('data-mc-pending'),
    })
    const frames = [read()]
    const observer = new MutationObserver(() => frames.push(read()))
    observer.observe(panel, { subtree: true, attributes: true, childList: true })
    return { frames, observer }
  })
  await luck.getByText('最大回撤', { exact: true }).click()
  await expect(mc.getByRole('img', { name: '最大回撤的模拟分布' })).toBeVisible()
  await expect(mc).toHaveAttribute('data-mc-pending', 'false')
  const frames = await changes.evaluate(({ frames, observer }) => {
    observer.disconnect()
    return frames
  })
  const first = frames[0]!
  const last = frames.at(-1)!
  expect(first.title).toBe('累计盈亏的模拟分布')
  expect(last.curve).not.toBe(first.curve)
  expect(frames.some((frame) => frame.pending === 'true')).toBe(true)
  for (const frame of frames) expect(frame.title).toBe(frame.curve === first.curve ? first.title : last.title)

  await menu.click()
  await page.getByRole('menuitem', { name: '月度收益' }).click()
  await expect(report.locator('[data-trial=monthly] [role=gridcell]').first()).toBeVisible()
  await report.getByRole('button', { name: '概览', exact: true }).click()
  expect(Number(await net.innerText())).toBe(total)
})
