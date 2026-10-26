// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// VSA WSD 柱（#618）：录下的 BTCUSDT 1 分钟行情，副图加 vsa-wsd。按画布像素断言：每根柱的蓝色高低差柱顶落在
// 副图坐标 (高 − 低) ÷ 最小价位 那一格，柱顶之上没有蓝色；绿色上影、红色下影（零线以下）、金色均线都真的画出来了。

type Probe = { rangeInside: number; rangeAbove: number; green: number; red: number; gold: number; dots: number }

test('chart-vsa-wsd 副图画出高低差柱、上下影、均线与点', async ({ page }) => {
  await open(page, { precision: 2 })
  const probe = await page.evaluate(async (): Promise<Probe> => {
    const chart = window.harness.chart!
    chart.setStudies([{ id: 'vsa', type: 'vsa-wsd', inputs: { period: 20 } }])
    await window.harness.frames(4)
    const bars = window.harness.history
    const range = chart.visibleLogicalRange()!
    const pane = chart.panes().find((item) => item.id === 'vsa')!
    const canvas = document.querySelectorAll('canvas')[0]
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const g = canvas.getContext('2d')!
    const near = (data: Uint8ClampedArray, at: number, rgb: number[], tol = 40) =>
      rgb.every((value, k) => Math.abs(data[at + k] - value) <= tol)
    const BLUE = [0x21, 0x96, 0xf3]
    // 取最高的那根可见柱：柱顶最容易分辨。
    const first = Math.max(0, Math.ceil(range.from))
    const last = Math.min(bars.length - 1, Math.floor(range.to))
    let best = first
    for (let k = first; k <= last; k++) if (bars[k].high - bars[k].low > bars[best].high - bars[best].low) best = k
    const x = Math.round(chart.logicalToCoordinate(best)! * scale)
    const value = (bars[best].high - bars[best].low) / 0.01
    const top = Math.round((pane.top + chart.priceToCoordinate(value, 'vsa')!) * scale)
    const column = g.getImageData(x, 0, 1, canvas.height).data
    const hit = (y: number) => near(column, y * 4, BLUE)
    const insideRows = [4, 8, 12].filter((d) => hit(top + d)).length
    const aboveRows = [4, 8, 12].filter((d) => hit(top - d)).length
    // 整个副图里各色像素数。
    const from = Math.round(pane.top * scale)
    const rows = Math.round(pane.height * scale)
    const all = g.getImageData(0, from, canvas.width, rows).data
    const count = (rgb: number[]) => {
      let n = 0
      for (let at = 0; at < all.length; at += 4) if (near(all, at, rgb, 24)) n++
      return n
    }
    return {
      rangeInside: insideRows,
      rangeAbove: aboveRows,
      green: count([0x00, 0xe6, 0x76]),
      red: count([0xff, 0x5a, 0x5a]),
      gold: count([0xda, 0xa5, 0x20]),
      dots: count([0x80, 0x80, 0x80]),
    }
  })
  expect(probe.rangeInside).toBeGreaterThanOrEqual(2)
  expect(probe.rangeAbove).toBe(0)
  expect(probe.green).toBeGreaterThan(20)
  expect(probe.red).toBeGreaterThan(20)
  expect(probe.gold).toBeGreaterThan(20)
  expect(probe.dots).toBeGreaterThan(5)
})
