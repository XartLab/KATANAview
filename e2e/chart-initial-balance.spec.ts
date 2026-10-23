// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 初始平衡 IB（#607）：模拟行情 03:00 UTC，1 分钟蜡烛图。当天 00:00 起的会话，前 60 分钟的最高最低是 IBH、IBL。
// 看用户看到的：区间之后、两根柱之间的空隙里，IBH 那一行是蓝色的线，IBL 那一行是红色的线。

test('chart-initial-balance', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'initial-balance', ref: 'initial-balance', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 120, undefined, {
    timeout: 20_000,
  })
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const day = 86_400_000
      const last = bars[bars.length - 1]
      const from = bars.findIndex((bar) => Math.floor(bar.time / day) === Math.floor(last.time / day))
      const end = bars[from].time + 3_600_000
      const range = bars.filter((bar, index) => index >= from && bar.time < end)
      const high = Math.max(...range.map((bar) => bar.high))
      const low = Math.min(...range.map((bar) => bar.low))
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const visible = chart.visibleLogicalRange()!
      // 区间之后、看得见的一根右边半个柱距的空隙
      const k = Math.max(from + range.length + 5, Math.ceil(visible.from) + 5)
      const x = (chart.logicalToCoordinate(k)! + chart.logicalToCoordinate(k + 1)!) / 2
      const pixel = (price: number) => {
        const y = chart.priceToCoordinate(price)!
        return [...g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data]
      }
      const [hr, , hb] = pixel(high)
      const [lr, lg] = pixel(low)
      return { high: hb - hr > 60, low: lr - lg > 60 }
    })
  await expect.poll(async () => (await sample()).high, { timeout: 5_000 }).toBe(true)
  expect((await sample()).low).toBe(true)
})
