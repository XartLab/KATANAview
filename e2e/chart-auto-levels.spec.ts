// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 自动画线（#677）：模拟行情的 1 分钟蜡烛图。看用户看到的：
// - 自动斐波回撤：画布上有 0.786 层级（青色 #00bcd4，蜡烛与网格都不用这个颜色）的横线像素；
// - 可见区均价：看得见的柱的收盘均价那一行、两根柱之间的空隙里是橙色的线；平移图表后均价变了，线跟着到新的价位。

const open = (page: Page, ref: string) =>
  openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: ref, ref, hidden: false }],
  })

const waitBars = (page: Page) =>
  page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 120, undefined, {
    timeout: 20_000,
  })

test('chart-auto-fib-retracement', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await open(page, 'auto-fib-retracement')
  await waitBars(page)
  const cyan = () =>
    page.evaluate(() => {
      const canvas = window.panelHarness.chart()!.screenshot()
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let count = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 40 && Math.abs(data[i + 1] - 188) < 30 && Math.abs(data[i + 2] - 212) < 30) count++
      }
      return count
    })
  await expect.poll(cyan, { timeout: 5_000 }).toBeGreaterThan(100)
})

test('chart-visible-average-price', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await open(page, 'visible-average-price')
  await waitBars(page)
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const visible = chart.visibleLogicalRange()!
      // 照图表的算法：露出一点就算可见
      const from = Math.max(0, Math.floor(visible.from + 0.5 + 1e-6))
      const to = Math.min(bars.length - 1, Math.ceil(visible.to - 0.5 - 1e-6))
      const range = bars.slice(from, to + 1)
      const average = range.reduce((sum, bar) => sum + bar.close, 0) / range.length
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const k = from + 5
      const x = (chart.logicalToCoordinate(k)! + chart.logicalToCoordinate(k + 1)!) / 2
      const y = chart.priceToCoordinate(average)!
      // 均价那一行上下 2 个像素内（线宽 2）有橙色
      const { data } = g.getImageData(Math.round(x * scale), Math.round((y - 2) * scale), 1, Math.round(4 * scale) + 1)
      let orange = false
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 200 && data[i + 1] > 110 && data[i + 1] < 190 && data[i + 2] < 80) orange = true
      }
      return { average, y, orange }
    })
  await expect.poll(async () => (await sample()).orange, { timeout: 5_000 }).toBe(true)
  // 价格轴的范围会随图稳下来（开图与平移后有一段过渡）：线的位置 y 要等画布不再变了才读，
  // 不然「原来的 y」读在过渡中间，跟平移后的 y 只差几个像素。
  await steady(page)
  const before = await sample()
  await page.evaluate(() => window.panelHarness.chart()!.scrollBars(-60))
  await expect.poll(async () => (await sample()).average, { timeout: 5_000 }).not.toBe(before.average)
  await steady(page)
  await expect.poll(async () => (await sample()).orange, { timeout: 5_000 }).toBe(true)
  // 新的均价离原来的线够远（不是原来那条线碰巧在采样的地方）
  expect(Math.abs((await sample()).y - before.y)).toBeGreaterThan(6)
})
