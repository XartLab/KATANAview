// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator } from '@playwright/test'
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'

// 改一次脚本或参数不再多叠一层（#1105）：图上还是那一层，报告里留着上一次的结果对照，能切回去。
// 这里在编辑器里改完 Pine 再运行，改参数的在 backtest-optimize.spec.ts。

const compareOf = (report: Locator) => report.getByRole('region', { name: '跟上一次比' })
/** 「净盈亏 a → b」里的两个数。 */
const netOf = async (report: Locator) =>
  (await compareOf(report).locator('[data-figure="net"]').innerText()).match(/[+-]?\d+\.\d+/g)!.slice(0, 2)

const pine = (fast: number, slow: number) => `//@version=6
strategy("我的均线", overlay = true, initial_capital = 1000000)
if ta.crossover(ta.sma(close, ${fast}), ta.sma(close, ${slow})) or bar_index % 40 == 3
    strategy.entry("多", strategy.long)
if ta.crossunder(ta.sma(close, ${fast}), ta.sma(close, ${slow})) or bar_index % 40 == 12
    strategy.close("多")`

test('backtest-before-pine', async ({ page, rig: _rig }) => {
  test.setTimeout(150_000)
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /回测时间序列动量|并回测/ }).click()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(pine(2, 5))
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  const picker = report.getByRole('button', { name: /我的均线/ })
  await expect(picker).toHaveCount(1, { timeout: 60_000 })
  const net = report.locator('[data-key="net"]')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(net).toContainText(/\d+\.\d+%/)
  const initial = (await net.textContent())!
  await expect(report.locator('[data-key="trades"] .k-keystats-value')).toHaveText(/^[1-9]\d*$/)
  // 只切这一层的标记，比较价格画布上的红绿像素，避免把另一层的箭头当作本层成交。
  const coloredPixels = () =>
    page.locator('.kc-pane:has(.kc-chart) canvas').evaluateAll((nodes) => {
      const probe = document.createElement('canvas').getContext('2d')!
      const colors = ['--pnl-up-area', '--pnl-down-area'].map((name) => {
        probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
        probe.fillRect(0, 0, 1, 1)
        return probe.getImageData(0, 0, 1, 1).data
      })
      let hits = 0
      for (const node of nodes) {
        if (!(node instanceof HTMLCanvasElement) || node.width < 300 || node.height < 100) continue
        const data = node.getContext('2d')?.getImageData(0, 0, node.width, node.height).data
        if (!data) continue
        for (let i = 0; i < data.length; i += 4)
          if (
            data[i + 3] === 255 &&
            colors.some((rgb) => rgb[0] === data[i] && rgb[1] === data[i + 1] && rgb[2] === data[i + 2])
          )
            hits++
      }
      return hits
    })
  const menu = report.locator('.kc-tester-tabs [data-active="true"]').getByRole('button', { name: '策略菜单' })
  await menu.click()
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  const marked = await coloredPixels()
  await page.getByRole('menuitem', { name: '隐藏标记' }).click()
  await expect.poll(coloredPixels).toBeLessThan(marked - 10)
  const hidden = await coloredPixels()
  // 等收起动画走完：动画里再点触发钮，会被当成点菜单外面
  await expect(page.getByRole('menu')).toHaveCount(0)
  await menu.click()
  await page.getByRole('menuitem', { name: '显示标记' }).click()
  await expect.poll(coloredPixels).toBeGreaterThan(hidden + 10)
  await report.getByRole('button', { name: '表现', exact: true }).click()
  await expect(report.locator('.kc-tester-performance')).toContainText(/净利润[+-]?\d+\.\d+/)
  await report.getByRole('button', { name: /^交易 \d+$/ }).click()
  await expect(report.locator('.kc-tester-grid tbody tr').first()).toContainText(/\d+\.\d+%/)
  await report.getByRole('button', { name: '概览', exact: true }).click()
  await expect(compareOf(report)).toHaveCount(0)

  await editor.fill(pine(3, 9))
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(net).toContainText(/\d+\.\d+%/, { timeout: 60_000 })
  await expect(net).not.toHaveText(initial, { timeout: 60_000 })
  await report.getByRole('button', { name: '运行详情' }).click()
  await report.getByRole('button', { name: '跟上一次比', exact: true }).click()
  const compare = compareOf(report)
  await expect(compare.locator('[data-figure="net"]')).toBeVisible({ timeout: 60_000 })
  await expect(compare.locator('[data-changes]')).toHaveText('脚本改过')
  const [was, now] = await netOf(report)
  // 图上还是一层「我的均线」。
  await expect(picker).toHaveCount(1)
  expect(was).not.toBe(now)
  await compare.getByRole('button', { name: '看改了哪几行' }).click()
  await expect(compare).toContainText('ta.crossover(ta.sma(close, 2), ta.sma(close, 5))')
  await expect(compare).toContainText('ta.crossover(ta.sma(close, 3), ta.sma(close, 9))')
  await compare.getByRole('button', { name: '切回上一次' }).click()
  await expect.poll(() => netOf(report), { timeout: 60_000 }).toEqual([now, was])
  // 概览只算已平净利润，跟上一次比含浮盈，各自切回原值。
  await expect(net).toHaveText(initial)
})
