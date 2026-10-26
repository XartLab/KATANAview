// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 双均线交叉（#675，TradingView MovingAvg2Line Cross）：模拟行情 1 分钟蜡烛图，默认快 9、慢 18 的 SMA。在页面里从柱上算出两条均线、
// 找出交叉的柱，看用户看到的：金叉那根低点下方、死叉那根高点上方，箭头那一点的颜色是涨色 / 跌色。

test('chart-ma2-cross', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'ma2-cross', ref: 'ma2-cross', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars() ?? []).length > 40, undefined, {
    timeout: 20_000,
  })
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const sma = (k: number, length: number) => {
        if (k < length - 1) return null
        let sum = 0
        for (let at = k - length + 1; at <= k; at++) sum += bars[at].close
        return sum / length
      }
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const seen: { side: string; ok: boolean }[] = []
      for (let k = Math.max(18, Math.ceil(range.from)); k <= Math.min(bars.length - 1, Math.floor(range.to) - 1); k++) {
        const [f0, s0, f1, s1] = [sma(k - 1, 9)!, sma(k - 1, 18)!, sma(k, 9)!, sma(k, 18)!]
        const up = f0 <= s0 && f1 > s1
        const down = f0 >= s0 && f1 < s1
        if (!up && !down) continue
        const x = chart.logicalToCoordinate(k)!
        // 箭头中心离 K 线 8px（间隔 4 + 半个箭头 4），取靠宽底那边 1px（跟 Delta 反转的箭头同一种画法）。
        const y = down ? chart.priceToCoordinate(bars[k].high)! - 9 : chart.priceToCoordinate(bars[k].low)! + 9
        const [r, gr] = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        seen.push({ side: down ? 'down' : 'up', ok: down ? r - gr > 60 : gr - r > 60 })
      }
      return seen
    })
  await expect.poll(async () => (await sample()).length, { timeout: 5_000 }).toBeGreaterThan(0)
  await expect.poll(async () => (await sample()).every((item) => item.ok), { timeout: 5_000 }).toBe(true)
  await page.locator('#pane').screenshot({ path: test.info().outputPath('ma2-cross.png') })
})
