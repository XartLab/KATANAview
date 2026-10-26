// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 动态价位（#608）：模拟行情 1 分钟蜡烛图（逐笔建的柱）上出 POC、价值区上下沿三条线。
// 看用户看到的：最后一根看得见的柱上，POC 那一行的像素是橙色的（红 > 绿 > 蓝）。

test('chart-dynamic-levels', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'levels', ref: 'dynamic-levels', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50, undefined, {
    timeout: 20_000,
  })
  const keys = await page.evaluate(
    () =>
      window.panelHarness
        .chart()!
        .studyData()
        .find((item) => item.id === 'levels')
        ?.plots.map((plot) => plot.key) ?? [],
  )
  expect(keys).toEqual(['poc', 'vah', 'val'])
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const data = chart.studyData().find((item) => item.id === 'levels')!
      const range = chart.visibleLogicalRange()!
      const index = Math.min(chart.mainSeries().bars().length - 1, Math.floor(range.to)) - 1
      const value = (key: string) => data.plots.find((plot) => plot.key === key)!.values[index]
      const poc = value('poc')
      if (poc === null || poc === undefined) return 'no poc'
      const high = value('vah')
      const low = value('val')
      if (high === null || low === null || !(low! <= poc && poc <= high!)) return `poc ${poc} outside ${low}–${high}`
      const x = chart.logicalToCoordinate(index)!
      const y = chart.priceToCoordinate(poc)!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const ctx = canvas.getContext('2d')!
      for (let dx = -2; dx <= 2; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const [r, g, b] = ctx.getImageData(Math.round((x + dx) * scale), Math.round((y + dy) * scale), 1, 1).data
          if (r > 200 && g > 110 && g < 200 && b < 80) return 'ok'
        }
      return 'not orange'
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe('ok')
  await expect(page.locator('.kc-legend').first()).toContainText('动态价位')
})
