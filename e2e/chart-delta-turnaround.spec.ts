// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// Delta 反转（#610）：模拟行情 1 分钟蜡烛图，柱从逐笔建。按 ATAS 的条件在页面里从柱上找出该有箭头的柱，
// 看用户看到的：向下信号那根高点上方、向上信号那根低点下方，箭头那一点的颜色是跌色 / 涨色。

test('chart-delta-turnaround', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'delta-turnaround', ref: 'delta-turnaround', hidden: false }],
  })
  await page.waitForFunction(
    () => (window.panelHarness.chart()?.mainSeries().bars() ?? []).some((bar) => bar.priceVolumes !== undefined),
    undefined,
    { timeout: 20_000 },
  )
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const delta = (k: number) => {
        let sum = 0
        const rows = bars[k].priceVolumes!
        for (let at = 0; at < rows.length; at += 5) sum += rows[at + 3] - rows[at + 4]
        return sum
      }
      const body = (k: number) => bars[k].close - bars[k].open
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const seen: { side: string; ok: boolean }[] = []
      for (let k = Math.max(2, Math.ceil(range.from)); k <= Math.min(bars.length - 1, Math.floor(range.to) - 1); k++) {
        if (!bars[k].priceVolumes) continue
        const down =
          body(k - 1) > 0 && body(k - 2) > 0 && body(k) < 0 && bars[k].high >= bars[k - 1].high && delta(k) < 0
        const up = body(k - 1) < 0 && body(k - 2) < 0 && body(k) > 0 && bars[k].low <= bars[k - 1].low && delta(k) > 0
        if (!down && !up) continue
        const x = chart.logicalToCoordinate(k)!
        // 箭头中心离 K 线 8px（间隔 4 + 半个箭头 4），取靠宽底那边 1px。
        const y = down ? chart.priceToCoordinate(bars[k].high)! - 9 : chart.priceToCoordinate(bars[k].low)! + 9
        const [r, gr] = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        seen.push({ side: down ? 'down' : 'up', ok: down ? r - gr > 60 : gr - r > 60 })
      }
      return seen
    })
  await expect.poll(async () => (await sample()).length, { timeout: 5_000 }).toBeGreaterThan(0)
  await expect.poll(async () => (await sample()).every((item) => item.ok), { timeout: 5_000 }).toBe(true)
})
