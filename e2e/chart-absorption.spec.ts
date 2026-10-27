// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 吸收（#606）：模拟行情 1 分钟蜡烛图，柱从逐笔建。用页面里的柱按同一条判据（放宽后的参数）算出该有点的柱，
// 看用户看到的：主动买被吸收的那根高点上方、主动卖被吸收的那根低点下方，有一个对应颜色（跌色 / 涨色）的点。
// 模拟行情的量很平，默认参数下一根都不满足，所以把三个阈值放宽（页面里按同样的值算），保证检查不会空过。

const PARAMS = { volumeFactor: 0.8, dominance: 0.2, progress: 0.5 }

test('chart-absorption', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'absorption', ref: 'absorption', hidden: false, params: PARAMS }],
  })
  await page.waitForFunction(
    () => (window.panelHarness.chart()?.mainSeries().bars() ?? []).some((bar) => bar.priceVolumes !== undefined),
    undefined,
    { timeout: 20_000 },
  )
  const sample = () =>
    page.evaluate((p) => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const delta = (k: number) => {
        let sum = 0
        const rows = bars[k].priceVolumes!
        for (let at = 0; at < rows.length; at += 5) sum += rows[at + 3] - rows[at + 4]
        return sum
      }
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const seen: { side: string; ok: boolean }[] = []
      for (let k = Math.max(1, Math.ceil(range.from)); k <= Math.min(bars.length - 1, Math.floor(range.to) - 1); k++) {
        if (!bars[k].priceVolumes) continue
        const before = bars.slice(Math.max(0, k - 20), k)
        const avg = (pick: (b: (typeof bars)[number]) => number) =>
          before.reduce((s, b) => s + pick(b), 0) / before.length
        const d = delta(k)
        const bar = bars[k]
        if (d === 0 || bar.volume < p.volumeFactor * avg((b) => b.volume)) continue
        if (Math.abs(d) / bar.volume < p.dominance) continue
        const dir = d > 0 ? 1 : -1
        if (dir * (bar.close - bar.open) > p.progress * avg((b) => b.high - b.low)) continue
        const x = chart.logicalToCoordinate(k)!
        // 圆点中心离 K 线外侧一段（间隔 + 半径），取靠近 K 线那边 8px 处周围找色
        const y = dir > 0 ? chart.priceToCoordinate(bar.high)! - 9 : chart.priceToCoordinate(bar.low)! + 9
        const [r, gr] = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        seen.push({ side: dir > 0 ? 'buy' : 'sell', ok: dir > 0 ? r - gr > 60 : gr - r > 60 })
      }
      return seen
    }, PARAMS)
  await expect.poll(async () => (await sample()).length, { timeout: 5_000 }).toBeGreaterThan(0)
  await expect.poll(async () => (await sample()).every((item) => item.ok), { timeout: 5_000 }).toBe(true)
})
