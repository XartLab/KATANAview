// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// OHLC 增强（#620）：模拟行情 1 小时线，开当日开盘（默认开，橙）、当日最高（绿）、当日最低（红）三条。
// 只画当前值：从最新一根画到右边，价格轴上标价。看用户看到的：最新一根右边的空隙里，三个价位所在的一行是对应的颜色；
// 价格轴最右边那几个像素，也是同一种颜色的价格标签。价格轴上的标签彼此会避让（离最新价近时被挤开一格），
// 所以标签在价位上下 40 像素以内找，线还是按价位那一行找。

test('chart-ohlc-plus', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'H1' },
    layers: [{ id: 'ohlc-plus', ref: 'ohlc-plus', hidden: false, params: { dHighOn: true, dLowOn: true } }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 60, undefined, {
    timeout: 20_000,
  })
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const day = 86_400_000
      const key = (time: number) => Math.floor(time / day)
      const last = bars.length - 1
      const today = bars.filter((bar) => key(bar.time) === key(bars[last].time))
      const expected = {
        open: today[0].open,
        high: Math.max(...today.map((bar) => bar.high)),
        low: Math.min(...today.map((bar) => bar.low)),
      }
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const x = (chart.logicalToCoordinate(last)! + chart.logicalToCoordinate(last + 1)!) / 2
      const pixel = (px: number, price: number, reach: number): number[][] | null => {
        const y = chart.priceToCoordinate(price)
        if (y === null) return null
        // 取价位上下 reach 像素的一小条，交给外面挑最像的（线只有 1 像素宽，reach 取 2）
        const top = Math.max(0, Math.round((y - reach) * scale))
        const rows = Math.round(reach * 2 * scale) + 1
        const column = g.getImageData(Math.round(px * scale), top, 1, rows).data
        return Array.from({ length: rows }, (_, row) => Array.from(column.slice(row * 4, row * 4 + 4)))
      }
      const axisX = chart.element.clientWidth - 8
      const colors = {
        open: { line: pixel(x, expected.open, 2), axis: pixel(axisX, expected.open, 40) },
        high: { line: pixel(x, expected.high, 2), axis: pixel(axisX, expected.high, 40) },
        low: { line: pixel(x, expected.low, 2), axis: pixel(axisX, expected.low, 40) },
      }
      return { expected, colors, today: today.length }
    })
  const near = (p: number[][] | null, test: (rgb: number[]) => boolean) => !!p && p.some(test)
  const orange = (p: number[][] | null) => near(p, (c) => c[0] > 200 && c[1] > 110 && c[1] < 200 && c[2] < 80)
  const green = (p: number[][] | null) => near(p, (c) => c[1] - c[0] > 60 && c[1] - c[2] > 60)
  const red = (p: number[][] | null) => near(p, (c) => c[0] - c[1] > 120 && c[0] - c[2] > 120)
  await expect.poll(async () => (await sample()).today, { timeout: 5_000 }).toBeGreaterThan(0)
  await expect.poll(async () => orange((await sample()).colors.open.line), { timeout: 5_000 }).toBe(true)
  const { colors } = await sample()
  expect(green(colors.high.line)).toBe(true)
  expect(red(colors.low.line)).toBe(true)
  expect(orange(colors.open.axis)).toBe(true)
  expect(green(colors.high.axis)).toBe(true)
  expect(red(colors.low.axis)).toBe(true)
})
