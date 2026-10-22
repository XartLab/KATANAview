// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// Order Flow 图型（#107）：模拟行情 03:00 UTC，加载最近 15 分钟的逐笔，一笔（同一毫秒同方向合成的一笔）一根，画成点与大圆。

/**
 * 看得见的每一笔：在它的第一个成交价、柱的中线上，小点是方向色（主动买偏绿、主动卖偏红）；量最大的那笔是大圆，圆心上方
 * 8px（字写不到、圆还盖得住）也是方向色。返回查了几笔，有一笔不对时 -1。
 */
const check = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()!
    const canvas = chart.screenshot()
    const ctx = canvas.getContext('2d')!
    const scale = canvas.width / chart.element.clientWidth
    const side = (index: number) => {
      const bar = bars[index]
      let sell = 0
      for (let at = 0; at < bar.priceVolumes!.length; at += 5) sell += bar.priceVolumes![at + 4]
      return (bar.buyVolume ?? 0) > sell ? 1 : sell > (bar.buyVolume ?? 0) ? -1 : 0
    }
    const toned = (x: number, y: number, want: number) => {
      const [r, g] = ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
      return want > 0 ? g - r > 60 : r - g > 60
    }
    const from = Math.max(0, Math.ceil(range.from))
    const to = Math.min(bars.length - 1, Math.floor(range.to))
    // 大单门槛是测试里设的 0.06。
    const threshold = 0.06
    let largest = from
    for (let index = from; index <= to; index++) if (bars[index].volume > bars[largest].volume) largest = index
    const large = []
    for (let index = from; index <= to; index++)
      if (bars[index].volume >= threshold) large.push(chart.logicalToCoordinate(index))
    let checked = 0
    for (let index = from; index <= to; index++) {
      if (side(index) === 0 || bars[index].volume >= threshold) continue
      // 大圆会盖住旁边的小点：离大圆近的不查。
      const x = chart.logicalToCoordinate(index)
      if (large.some((center) => Math.abs(center - x) < 30)) continue
      if (!toned(x, chart.priceToCoordinate(bars[index].open)!, side(index))) return -1
      checked++
    }
    if (bars[largest].volume < threshold) return -1
    if (
      side(largest) !== 0 &&
      !toned(chart.logicalToCoordinate(largest), chart.priceToCoordinate(bars[largest].open)! - 8, side(largest))
    )
      return -1
    return checked
  })

test('chart-order-flow', async ({ page }) => {
  // 大单门槛设成 0.06（模拟行情一笔的中位数约 0.04）：看得见的里面总有几个大圆。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { chartType: 'orderFlow', orderFlowMinVolume: 0.06 },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 100, undefined, {
    timeout: 20_000,
  })
  // 一笔一根：同一毫秒、同一方向的不会分在相邻的两根里；时间跨度是最近 15 分钟。
  const shape = await page.evaluate(() => {
    const bars = window.panelHarness.chart()!.mainSeries().bars()
    const sideOf = (bar: (typeof bars)[number]) => ((bar.buyVolume ?? 0) > 0 ? 'buy' : 'sell')
    let split = 0
    for (let index = 1; index < bars.length; index++)
      if (bars[index].time === bars[index - 1].time && sideOf(bars[index]) === sideOf(bars[index - 1])) split++
    return { split, span: bars[bars.length - 1].time - bars[0].time }
  })
  expect(shape.split).toBe(0)
  expect(shape.span).toBeLessThanOrEqual(15 * 60_000)
  expect(shape.span).toBeGreaterThan(14 * 60_000)
  await expect.poll(() => check(page), { timeout: 5_000 }).toBeGreaterThan(5)
  await expect(page.locator('.kc-legend').first()).toContainText('Order Flow')
  await expectPanel(page, 'chart-order-flow.png')
  // 放大、平移之后点还在各自的价上（放大是让大圆旁边空出来的小点多一些，缩小时几乎每个小点旁边都有大圆）。
  await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    chart.zoom(2)
    chart.scrollBars(-40)
  })
  await expect.poll(() => check(page), { timeout: 5_000 }).toBeGreaterThan(5)
})
