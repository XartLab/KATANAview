// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 价格轴的「+」（#837，照 TradingView 的 Plus button on price scale）：不在回放交易时也有，菜单只有「在某价添加告警…」；
// 点了打开建告警窗，带上品种与那一价。设置「价格轴 › 加号按钮」关掉就不出现。回放交易时多出下单项的那一半见 replay-trading.spec.ts。
// 建告警窗是外壳的，测试台只记下面板要打开它（panelHarness.dialogs）。

async function openChart(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, group: 'A', width: 640, height: 360, settings })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
}

/** 指针放到主图里 y 那一高度，返回那一价（按图的精度取整，跟「+」上写的一样）。 */
async function hover(page: Page, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(box.x + 200, box.y + y)
  return page.evaluate((at) => {
    const chart = window.panelHarness.chart()!
    return Number(chart.coordinateToPrice(at)!.toFixed(chart.options().precision ?? 1))
  }, y)
}

test('price-axis-plus-alert', async ({ page }) => {
  await openChart(page)
  const price = await hover(page, 150)
  const text = String(price)
  const plus = page.getByRole('button', { name: /^在 .+ 加提醒$/ })
  await expect(plus).toBeVisible()
  await expect(plus).toHaveText('+')
  // 「+」贴在价格轴左边、跟指针同一高度。
  const box = (await plus.boundingBox())!
  const chart = (await page.locator('.kc-live-chart').boundingBox())!
  expect(Math.abs(box.y + box.height / 2 - (chart.y + 150))).toBeLessThanOrEqual(2)
  expect(box.x).toBeGreaterThan(chart.x + chart.width / 2)

  await plus.click()
  const menu = page.getByRole('menu', { name: /^在 .+ 加提醒$/ })
  await expect(menu).toBeVisible()
  // 不在回放交易：只有告警一项，没有下单项。
  await expect(menu.getByRole('menuitem')).toHaveCount(1)
  await menu.getByRole('menuitem', { name: `在 ${text} 添加提醒…` }).click()
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.dialogs))
    .toEqual([{ type: 'alert', symbol: SIM1, price }])
})

test('price-axis-plus-off', async ({ page }) => {
  await openChart(page, { plusButton: false })
  await hover(page, 150)
  // 等几帧让十字线跟上指针，「+」仍然没有。
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  await expect(page.getByRole('button', { name: /^在 .+ 加提醒$/ })).toHaveCount(0)
})
