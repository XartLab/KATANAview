// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 成交量异动（#591）：模拟行情 1 分钟蜡烛图。页面里按定义从柱的成交量算 z（前 20 根、不含这根，总体标准差），
// 看用户看到的：过阈值的那根 K 线高点上方 8px（间隔 4 + 半个圆点 4）是橙色圆点、没过的那里不是；
// 副图零线上方 2px，过阈值的柱是橙色、z 为正但没过阈值的柱不是橙色（太矮的柱跳过）。

test('chart-volume-spike', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'spike', ref: 'volume-spike', hidden: false }],
  })
  await page.waitForFunction(
    () =>
      (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 40 &&
      window.panelHarness.chart()!.panes().length === 2,
    undefined,
    { timeout: 20_000 },
  )
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const pane = chart.panes().find((item) => item.id === 'spike')!
      // 系列色板的橙色 #e85a12
      const orange = (x: number, y: number) => {
        const [r, gr, b] = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        return Math.abs(r - 232) <= 12 && Math.abs(gr - 90) <= 12 && Math.abs(b - 18) <= 12
      }
      const zero = pane.top + chart.priceToCoordinate(0, 'spike')!
      const z = (k: number) => {
        const window = bars.slice(k - 20, k).map((bar) => bar.volume)
        const mean = window.reduce((sum, value) => sum + value, 0) / 20
        const std = Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 20)
        return std > 0 ? (bars[k].volume - mean) / std : null
      }
      const seen = { spikes: 0, quiet: 0, wrong: [] as string[] }
      for (let k = Math.max(20, Math.ceil(range.from)); k <= Math.min(bars.length - 1, Math.floor(range.to)); k++) {
        const value = z(k)
        if (value === null || value <= 0.5) continue
        const spike = value >= 2.5
        const x = chart.logicalToCoordinate(k)!
        const dot = chart.priceToCoordinate(bars[k].high)! - 8
        const column = zero - 2
        if (dot > 0 && orange(x, dot) !== spike) seen.wrong.push(`dot ${k} z=${value.toFixed(2)}`)
        if (orange(x, column) !== spike) seen.wrong.push(`column ${k} z=${value.toFixed(2)}`)
        if (spike) seen.spikes++
        else seen.quiet++
      }
      return seen
    })
  await expect.poll(async () => (await sample()).spikes, { timeout: 10_000 }).toBeGreaterThan(0)
  await expect.poll(async () => (await sample()).wrong, { timeout: 5_000 }).toEqual([])
  expect((await sample()).quiet).toBeGreaterThan(0)
  await expect(page.locator('.kc-legend.is-pane')).toContainText('量异动')
})

test('chart-volume-spike-no-pane：关掉「副图柱」后副图窗格收起，主图上的圆点照画，图例进主图（#1123）', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'spike', ref: 'volume-spike', hidden: false, params: { histogram: false } }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 40, undefined, {
    timeout: 20_000,
  })
  // 只剩主图一格，占满整个绘图区的高（没有一块空副图）。
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.panelHarness
          .chart()!
          .panes()
          .map((pane) => pane.id),
      ),
    )
    .toEqual(['main'])
  const heights = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const [main] = chart.panes()
    return { main: main.height, all: chart.panes().reduce((sum, pane) => sum + pane.height, 0) }
  })
  expect(heights.main).toBe(heights.all)
  // 过阈值的那根 K 线高点上方 8px 还是橙色圆点（标记画在主图，跟有副图时一样）。
  const dots = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const orange = (x: number, y: number) => {
        const [r, gr, b] = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        return Math.abs(r - 232) <= 12 && Math.abs(gr - 90) <= 12 && Math.abs(b - 18) <= 12
      }
      let spikes = 0
      for (let k = Math.max(20, Math.ceil(range.from)); k <= Math.min(bars.length - 1, Math.floor(range.to)); k++) {
        const window = bars.slice(k - 20, k).map((bar) => bar.volume)
        const mean = window.reduce((sum, value) => sum + value, 0) / 20
        const std = Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 20)
        if (std <= 0 || (bars[k].volume - mean) / std < 2.5) continue
        const dot = chart.priceToCoordinate(bars[k].high)! - 8
        if (dot > 0 && orange(chart.logicalToCoordinate(k)!, dot)) spikes++
      }
      return spikes
    })
  await expect.poll(dots, { timeout: 10_000 }).toBeGreaterThan(0)
  // 图例在主图里，没有副图图例。
  await expect(page.locator('.kc-legend.is-pane')).toHaveCount(0)
  await expect(page.locator('.kc-legend:not(.is-pane)')).toContainText('量异动')
})
