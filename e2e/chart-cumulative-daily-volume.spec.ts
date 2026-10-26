// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 日内累计成交量（#612）：模拟行情 03:00 UTC，1 分钟蜡烛图，历史跨过前一天的 UTC 零点。
// 看用户看到的：副图里零点之前最后一根的柱很高（前一天累计的），零点后第一根又变得很矮（从 0 重新累加）；柱是默认的蓝色。

test('chart-cumulative-daily-volume', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'cumulative-daily-volume', ref: 'cumulative-daily-volume', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  // 把零点前后各 40 根拉进视野；副图的价格轴接上数据后会缓动一会儿，等它停下再看（取样对上为止）。
  await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const day = 86_400_000
    const k = bars.findIndex(
      (bar, index) => index > 0 && Math.floor(bar.time / day) !== Math.floor(bars[index - 1].time / day),
    )
    chart.setVisibleLogicalRange({ from: k - 40, to: k + 40 })
  })
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const day = 86_400_000
      const k = bars.findIndex(
        (bar, index) => index > 0 && Math.floor(bar.time / day) !== Math.floor(bars[index - 1].time / day),
      )
      // 照指标的定义从柱上累加：零点前最后一根的累计、零点后第一根的累计
      let before = 0
      for (let i = k - 1; i >= 0 && Math.floor(bars[i].time / day) === Math.floor(bars[k - 1].time / day); i--)
        before += bars[i].volume
      const after = bars[k].volume
      const pane = chart.panes().find((item) => item.id === 'cumulative-daily-volume')!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const blue = (x: number, price: number) => {
        const y = pane.top + chart.priceToCoordinate(price, 'cumulative-daily-volume')!
        const [r, , b] = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        return b - r > 60
      }
      const xBefore = chart.logicalToCoordinate(k - 1)!
      const xAfter = chart.logicalToCoordinate(k)!
      return {
        ratio: before / after,
        // 零点前那根的柱画到 90% 高；零点后第一根在同样的高度上没有柱，在它自己的一半高度上有柱
        tallBefore: blue(xBefore, before * 0.9),
        tallAfter: blue(xAfter, before * 0.9),
        shortAfter: blue(xAfter, after / 2),
      }
    })
  await expect.poll(async () => (await sample()).tallBefore, { timeout: 8_000 }).toBe(true)
  const result = await sample()
  expect(result.ratio).toBeGreaterThan(20)
  expect(result.tallAfter).toBe(false)
  expect(result.shortAfter).toBe(true)
  await page.screenshot({ path: '.scratchpad/612-after.png' })
})
