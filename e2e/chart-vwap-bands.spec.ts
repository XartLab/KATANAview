// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// VWAP 按周重置、开两条标准差带（#592）：模拟行情 1 分钟蜡烛图上出 VWAP 加四条带线，带线真画在图上（像素是带的紫色）。

test('chart-vwap-bands', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'vwap', ref: 'vwap-twap', hidden: false, params: { anchor: 'week', band1: 1, band2: 2 } }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50, undefined, {
    timeout: 20_000,
  })
  const keys = await page.evaluate(
    () =>
      window.panelHarness
        .chart()!
        .studyData()
        .find((item) => item.id === 'vwap')
        ?.plots.map((plot) => plot.key) ?? [],
  )
  expect(keys).toEqual(['vwap', 'upper1', 'lower1', 'upper2', 'lower2'])
  // 看用户看到的：最后一根看得见的柱上，外带的上线画在它的值上，像素偏紫（蓝 > 绿）。
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const data = chart.studyData().find((item) => item.id === 'vwap')!
      const range = chart.visibleLogicalRange()!
      const index = Math.min(chart.mainSeries().bars().length - 1, Math.floor(range.to)) - 1
      const value = data.plots.find((plot) => plot.key === 'upper2')!.values[index]
      if (value === null || value === undefined) return 'no value'
      const x = chart.logicalToCoordinate(index)!
      const y = chart.priceToCoordinate(value)!
      // 带要离开 VWAP 线本身 (VWAP 也是紫色), 不然带算没了也会读到紫色。
      const middle = chart.priceToCoordinate(data.plots.find((plot) => plot.key === 'vwap')!.values[index]!)!
      if (middle - y < 3) return `band on vwap (${middle - y}px)`
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const ctx = canvas.getContext('2d')!
      for (let dy = -1; dy <= 1; dy++) {
        const [r, g, b] = ctx.getImageData(Math.round(x * scale), Math.round((y + dy) * scale), 1, 1).data
        if (b - g > 25 && r - g > 10) return 'ok'
      }
      return 'not violet'
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe('ok')
  await expect(page.locator('.kc-legend').first()).toContainText('VWAP')
})
