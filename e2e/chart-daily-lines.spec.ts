// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 日线价位（#590）：模拟行情 1 小时线。默认 PDH（蓝）、PDL（红）、DO（黄）三条线，从今天第一根画到右边，价格轴上标价。
// 看用户看到的：最新一根右边的空隙里，那三个价位所在的一行是对应的颜色；价格轴最右边那几个像素，也是同一种颜色的价格标签。

test('chart-daily-lines', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'H1' },
    layers: [{ id: 'daily-lines', ref: 'daily-lines', hidden: false }],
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
      const first = bars.findIndex((bar) => key(bar.time) === key(bars[last].time))
      const previous = bars.filter((bar) => key(bar.time) === key(bars[last].time) - 1)
      const expected = {
        pdh: Math.max(...previous.map((bar) => bar.high)),
        pdl: Math.min(...previous.map((bar) => bar.low)),
        do: bars[first].open,
      }
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const x = (chart.logicalToCoordinate(last)! + chart.logicalToCoordinate(last + 1)!) / 2
      const pixel = (px: number, price: number): number[][] | null => {
        const y = chart.priceToCoordinate(price)
        if (y === null) return null
        // 线只有 1 像素宽：取上下各两像素的一小条，交给外面挑最像的
        const column = g.getImageData(Math.round(px * scale), Math.round(y * scale) - 2, 1, 5).data
        return Array.from({ length: 5 }, (_, row) => Array.from(column.slice(row * 4, row * 4 + 4)))
      }
      const axisX = chart.element.clientWidth - 8
      const colors = {
        pdh: { line: pixel(x, expected.pdh), axis: pixel(axisX, expected.pdh) },
        pdl: { line: pixel(x, expected.pdl), axis: pixel(axisX, expected.pdl) },
        do: { line: pixel(x, expected.do), axis: pixel(axisX, expected.do) },
      }
      return { expected, colors, previous: previous.length }
    })
  const near = (p: number[][] | null, test: (rgb: number[]) => boolean) => !!p && p.some(test)
  const blue = (p: number[][] | null) => near(p, (c) => c[2] - c[0] > 60)
  const red = (p: number[][] | null) => near(p, (c) => c[0] - c[1] > 60)
  const yellow = (p: number[][] | null) => near(p, (c) => c[0] > 150 && c[1] > 120 && c[2] < 90)
  await expect.poll(async () => (await sample()).previous, { timeout: 5_000 }).toBeGreaterThan(0)
  await expect.poll(async () => blue((await sample()).colors.pdh.line), { timeout: 5_000 }).toBe(true)
  const { colors } = await sample()
  expect(red(colors.pdl.line)).toBe(true)
  expect(yellow(colors.do.line)).toBe(true)
  expect(blue(colors.pdh.axis)).toBe(true)
  expect(red(colors.pdl.axis)).toBe(true)
  expect(yellow(colors.do.axis)).toBe(true)
})
