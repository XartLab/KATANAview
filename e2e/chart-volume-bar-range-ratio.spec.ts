// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 量程比（#614）：模拟行情 1 分钟蜡烛图下面多一个副图，画每根柱的成交量 ÷ (高 − 低)。
// 看用户看到的：最后一根看得见的柱上，副图里那个值的位置是蓝线。

test('chart-volume-bar-range-ratio', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'vbrr', ref: 'volume-bar-range-ratio', hidden: false }],
  })
  await page.waitForFunction(
    () =>
      (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50 &&
      window.panelHarness.chart()!.panes().length === 2,
    undefined,
    { timeout: 20_000 },
  )
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const data = chart.studyData().find((item) => item.id === 'vbrr')!
      const range = chart.visibleLogicalRange()!
      const index = Math.min(bars.length - 1, Math.floor(range.to)) - 1
      const value = data.plots[0].values[index]
      if (value === null || value === undefined) return 'no value'
      const bar = bars[index]
      if (Math.abs(value - bar.volume / (bar.high - bar.low)) > 1e-9 && bar.high !== bar.low) return 'wrong value'
      const pane = chart.panes().find((item) => item.id === 'vbrr')!
      const x = chart.logicalToCoordinate(index)!
      const y = pane.top + chart.priceToCoordinate(value, 'vbrr')!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const ctx = canvas.getContext('2d')!
      for (let dy = -1; dy <= 1; dy++) {
        const [r, g, b] = ctx.getImageData(Math.round(x * scale), Math.round((y + dy) * scale), 1, 1).data
        if (b > 200 && b - r > 80 && g > 100) return 'ok'
      }
      return 'not blue'
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe('ok')
  await expect(page.locator('.kc-legend').filter({ hasText: '量程比' }).first()).toBeVisible()
})
