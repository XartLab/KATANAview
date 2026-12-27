// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator } from '@playwright/test'
import { expect, openApp, test } from './journeys/okx'

// 改一次脚本或参数不再多叠一层（#1105）：图上还是那一层，报告里留着上一次的结果对照，能切回去。
// 这里在编辑器里改完 Pine 再运行，改参数的在 backtest-optimize.spec.ts。

const compareOf = (report: Locator) => report.getByRole('region', { name: '跟上一次比' })
/** 「净盈亏 a → b」里的两个数。 */
const netOf = async (report: Locator) =>
  (await compareOf(report).locator('[data-figure="net"]').innerText()).match(/[+-]?\d+\.\d+/g)!.slice(0, 2)

const pine = (fast: number, slow: number) => `//@version=6
strategy("我的均线", overlay = true)
if ta.crossover(ta.sma(close, ${fast}), ta.sma(close, ${slow}))
    strategy.entry("多", strategy.long)
if ta.crossunder(ta.sma(close, ${fast}), ta.sma(close, ${slow}))
    strategy.close("多")`

test('backtest-before-pine', async ({ page, rig: _rig }) => {
  test.setTimeout(150_000)
  await openApp(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '量化研究' }).click()
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /并回测/ }).click()
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(pine(2, 5))
  await page.getByRole('toolbar', { name: '脚本编辑器' }).getByRole('button', { name: '运行', exact: true }).click()
  const picker = report.getByRole('combobox').first()
  await expect(picker).toContainText('我的均线', { timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  await expect(compareOf(report)).toHaveCount(0)

  await editor.fill(pine(3, 9))
  await page.getByRole('toolbar', { name: '脚本编辑器' }).getByRole('button', { name: '运行', exact: true }).click()
  // 页头的「跟上一次比」是个短标签，点开才有对照。
  await report.getByRole('button', { name: '跟上一次比', exact: true }).click()
  const compare = compareOf(report)
  await expect(compare.locator('[data-figure="net"]')).toBeVisible({ timeout: 60_000 })
  await expect(compare.locator('[data-changes]')).toHaveText('脚本改过')
  const [was, now] = await netOf(report)
  // 图上还是一层「我的均线」。
  await picker.click()
  await expect(page.getByRole('option', { name: /我的均线/ })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await compare.getByRole('button', { name: '看改了哪几行' }).click()
  await expect(compare).toContainText('ta.crossover(ta.sma(close, 2), ta.sma(close, 5))')
  await expect(compare).toContainText('ta.crossover(ta.sma(close, 3), ta.sma(close, 9))')
  await compare.getByRole('button', { name: '切回上一次' }).click()
  await expect.poll(() => netOf(report), { timeout: 60_000 }).toEqual([now, was])
})
