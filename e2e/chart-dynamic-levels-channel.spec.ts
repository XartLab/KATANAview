// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 动态价位通道（#609）：模拟行情 1 分钟蜡烛图，柱从逐笔建。取一对看得见的相邻柱，在两根柱之间的空隙里
// （线是连着两根的中线画的，取两端读数的平均）看用户看到的：POC 那一行是青色的线，VAL 与 VAH 之间（不在线上）比通道外多了红色底色。

test('chart-dynamic-levels-channel', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'dlc', ref: 'dynamic-levels-channel', hidden: false, params: { period: 10 } }],
  })
  await page.waitForFunction(
    () => (window.panelHarness.chart()?.mainSeries().bars() ?? []).filter((bar) => bar.priceVolumes).length > 30,
    undefined,
    { timeout: 20_000 },
  )
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const data = chart.studyData().find((item) => item.id === 'dlc')
      if (!data) return null
      const get = (key: string) => data.plots.find((plot) => plot.key === key)!.values
      const [vah, val, poc] = [get('vah'), get('val'), get('poc')]
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const pixel = (x: number, y: number) => [
        ...g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data,
      ]
      for (let k = Math.max(0, Math.ceil(range.from)); k < Math.floor(range.to) - 1; k++) {
        if ([vah, val, poc].some((values) => values[k] === null || values[k + 1] === null)) continue
        const x = (chart.logicalToCoordinate(k)! + chart.logicalToCoordinate(k + 1)!) / 2
        const mid = (values: (number | null)[]) => chart.priceToCoordinate((values[k]! + values[k + 1]!) / 2)!
        const [yPoc, yHigh, yLow] = [mid(poc), mid(vah), mid(val)]
        // 通道里离 POC 线至少 6px 的一点，和通道上方 20px 的一点比。
        if (yLow - yHigh < 24) continue
        const inside = [0.25, 0.5, 0.75].map((f) => yHigh + (yLow - yHigh) * f).find((y) => Math.abs(y - yPoc) > 6)
        if (inside === undefined) continue
        const [r, gr, b] = pixel(x, yPoc)
        const [ir, , ib] = pixel(x, inside)
        const [or, , ob] = pixel(x, yHigh - 20)
        return { poc: gr - r > 80 && b - r > 80, fill: ir - or >= 6 && ir > ib, outside: or - ob, k }
      }
      return { none: true }
    })
  await expect.poll(async () => (await sample())?.none === undefined, { timeout: 8_000 }).toBe(true)
  const seen = (await sample())!
  expect(seen.poc).toBe(true)
  expect(seen.fill).toBe(true)
})
