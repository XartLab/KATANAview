// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// K 线量过滤（#615）：录制的 BTCUSDT 1 分钟行情，下限设成可见柱成交量的中位数、上限关掉。
// 断言用户看到的：量 ≥ 中位数的 K 线（影线与实体的那一列）里有过滤色的像素，量更小的一根都没有；两种柱都至少有一根。

const FILTER = '#ff00ff'

test('bars-volume-filter：达标的 K 线涂成过滤色，别的保持涨跌色', async ({ page }) => {
  await open(page, { buttons: { navigation: 'hidden' } })
  const result = await page.evaluate(async (color) => {
    const chart = window.harness.chart!
    const range = chart.visibleLogicalRange()!
    const bars = chart.mainSeries().bars()
    const from = Math.max(0, Math.ceil(range.from))
    const to = Math.min(bars.length - 1, Math.floor(range.to))
    const volumes = bars
      .slice(from, to + 1)
      .map((bar) => bar.volume)
      .sort((a, b) => a - b)
    const median = volumes[Math.floor(volumes.length / 2)]
    const paint = () => {
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const want = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
      const out: { matched: boolean; painted: boolean }[] = []
      for (let k = from; k <= to; k++) {
        const x = Math.round(chart.logicalToCoordinate(k)! * scale)
        const top = Math.round(chart.priceToCoordinate(bars[k].high)! * scale)
        const bottom = Math.round(chart.priceToCoordinate(bars[k].low)! * scale)
        const data = g.getImageData(x - 1, top, 3, Math.max(1, bottom - top + 1)).data
        let painted = false
        for (let at = 0; at < data.length; at += 4)
          if (want.every((value, i) => Math.abs(data[at + i] - value) < 12)) painted = true
        out.push({ matched: bars[k].volume >= median, painted })
      }
      return out
    }
    const before = paint()
    chart.setStudies([
      {
        id: 'bvf',
        type: 'bars-volume-filter',
        inputs: { minEnabled: true, min: median, maxEnabled: false, color },
      },
    ])
    await window.harness.frames(3)
    return { before, after: paint() }
  }, FILTER)
  expect(result.before.some((item) => item.painted)).toBe(false)
  expect(result.after.filter((item) => item.matched).length).toBeGreaterThan(0)
  expect(result.after.filter((item) => !item.matched).length).toBeGreaterThan(0)
  expect(result.after.filter((item) => item.matched).every((item) => item.painted)).toBe(true)
  expect(result.after.filter((item) => !item.matched).some((item) => item.painted)).toBe(false)
})
