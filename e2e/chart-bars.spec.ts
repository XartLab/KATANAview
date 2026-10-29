// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { bodyTones } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 非时间柱（#102）：模拟行情下从逐笔建 ATAS 的几种柱。时间固定在 03:00 UTC，今天的柱从 0 点建起，三个小时的逐笔；
// 测试台里订单流的宿主跑在页面这个线程（跟画图的宿主一样），时间由 page.clock 管，所以柱每次都一样。

async function openBars(page: Page, settings: Record<string, unknown>) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height: 360, settings })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
}

/** 每根柱的笔数（价位明细里每行第三个数加起来）、开收与时间。 */
const summary = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map((bar) => {
        let trades = 0
        for (let at = 2; at < bar.priceVolumes!.length; at += 5) trades += bar.priceVolumes![at]
        return { time: bar.time, open: bar.open, close: bar.close, trades }
      }),
  )

test('chart-tick-bars', async ({ page }) => {
  // Tick 500：每根正好 500 笔（最后一根还在形成），从今天 0 点起；图例写「Tick 500」，不是分钟（测试台没有工具条）。
  await openBars(page, { barType: 'tick', barSize: 500 })
  const bars = await summary(page)
  expect(bars.length).toBeGreaterThan(50)
  expect(bars.slice(0, -1).every((bar) => bar.trades === 500)).toBe(true)
  expect(bars.at(-1)!.trades).toBeLessThanOrEqual(500)
  expect(bars[0].time).toBeGreaterThanOrEqual(Date.UTC(2026, 9, 8))
  expect(bars.every((bar, index) => index === 0 || bar.time >= bars[index - 1].time)).toBe(true)
  await expect(page.locator('.kc-chart').getByText('Tick 500', { exact: true })).toBeVisible()
  await expect(page.getByText('未实装')).toHaveCount(0)
  // 画出来的柱：实体中心的颜色跟涨跌对得上（至少 10 根）。
  await expect.poll(() => bodyTones(page), { timeout: 5_000 }).toBeGreaterThanOrEqual(10)
})

test('chart-renko-bars', async ({ page }) => {
  // 砖形图 300：砖身正好 300 个最小价位（30.0），带影线；最后一根还在形成，开收是成交价。
  await openBars(page, { barType: 'renko', barSize: 300 })
  const bars = await summary(page)
  expect(bars.length).toBeGreaterThan(20)
  expect(bars.slice(0, -1).every((bar) => Math.abs(Math.abs(bar.close - bar.open) - 30) < 1e-6)).toBe(true)
  await expect.poll(() => bodyTones(page), { timeout: 5_000 }).toBeGreaterThanOrEqual(5)
})

test('chart-bars-too-dense', async ({ page }) => {
  // 柱子设得太小，一天超过 2 万根：停下来说清楚，能重试、能改回时间柱。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 360,
    settings: { barType: 'tick', barSize: 1 },
  })
  await expect(page.getByText('Tick 1 没建出来')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/柱太密：一天超过 20,000 根/)).toBeVisible()
  await expect(page.getByRole('button', { name: '改回时间柱' })).toBeVisible()
})
