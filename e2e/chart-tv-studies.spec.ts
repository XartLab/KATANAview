// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 搬来的 TradingView 内置指标（#158）与 K 线形态（#168）：模拟行情 1 分钟蜡烛图上挂超级趋势与「全部 K 线形态」。

test('chart-tv-studies', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [
      { id: 'supertrend', ref: 'supertrend', hidden: false },
      { id: 'pattern-all-patterns', ref: 'pattern-all-patterns', hidden: false },
    ],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50, undefined, {
    timeout: 20_000,
  })
  // 看用户看到的：最后一根看得见的柱上，超级趋势那条线画在它的值上，颜色是上升段的绿或下降段的红。
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const data = chart.studyData().find((item) => item.id === 'supertrend')
      if (!data) return 'no data'
      const range = chart.visibleLogicalRange()!
      const index = Math.min(chart.mainSeries().bars().length - 1, Math.floor(range.to)) - 1
      const up = data.plots[0].values[index]
      const down = data.plots[1].values[index]
      const value = up ?? down
      if (value === null || value === undefined) return 'no value'
      const x = chart.logicalToCoordinate(index)!
      const y = chart.priceToCoordinate(value)!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const ctx = canvas.getContext('2d')!
      // 线宽 1px，抗锯齿下取上下各一像素里最饱和的那个。
      let best = [0, 0, 0]
      for (let dy = -1; dy <= 1; dy++) {
        const [r, g, b] = ctx.getImageData(Math.round(x * scale), Math.round((y + dy) * scale), 1, 1).data
        if (Math.abs(g - r) > Math.abs(best[1] - best[0])) best = [r, g, b]
      }
      const [r, g] = best
      return up !== null && up !== undefined ? (g - r > 40 ? 'ok' : `up ${best}`) : r - g > 40 ? 'ok' : `down ${best}`
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe('ok')
  // 图例写超级趋势的短名。
  await expect(page.locator('.kc-legend').first()).toContainText('ST')
})
