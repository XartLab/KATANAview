// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// K 线形态（#616）：录下的 BTCUSDT 1 分钟行情，柱上有成交量与主动买入量（没有价位明细）。
// 条件：阳线、Delta 为正、实体至少 50 个最小价位（价格精度 2 位，即 0.5）。页面里从同一份柱按这三条算出该涂蓝的柱，
// 再读画布像素：实体中心那一点，该涂的是涂色的蓝，别的柱不是（是涨跌色）。

const BLUE = [0x3c, 0x86, 0xd8]

test('满足条件的柱在主图上涂成蓝色，别的柱保持涨跌色', async ({ page }) => {
  await open(page, {}, { spacing: 14 })
  await page.evaluate(async () => {
    window.harness.chart!.setStudies([
      {
        id: 'bp',
        type: 'bars-pattern',
        inputs: { direction: 'bull', minDeltaOn: true, minDelta: 0.000001, minBodyOn: true, minBody: 50 },
      },
    ])
    await window.harness.frames(3)
  })
  const result = await page.evaluate((blue) => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    const range = chart.visibleLogicalRange()!
    const canvas = chart.screenshot()
    const g = canvas.getContext('2d')!
    const scale = canvas.width / chart.element.clientWidth
    const isBlue = (x: number, y: number) => {
      const [r, gr, b] = g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
      return Math.abs(r - blue[0]) < 25 && Math.abs(gr - blue[1]) < 25 && Math.abs(b - blue[2]) < 25
    }
    let matched = 0
    let others = 0
    const wrong: number[] = []
    for (let k = Math.max(0, Math.ceil(range.from)); k <= Math.min(bars.length - 1, Math.floor(range.to)); k++) {
      const bar = bars[k]
      const top = chart.priceToCoordinate(Math.max(bar.open, bar.close))!
      const bottom = chart.priceToCoordinate(Math.min(bar.open, bar.close))!
      if (bottom - top < 5) continue
      const delta = 2 * bar.buyVolume! - bar.volume
      const should = bar.close > bar.open && delta > 0 && Math.round(Math.abs(bar.close - bar.open) * 100) >= 50
      const x = chart.logicalToCoordinate(k)!
      if (isBlue(x, (top + bottom) / 2) !== should) wrong.push(k)
      if (should) matched++
      else others++
    }
    return { matched, others, wrong }
  }, BLUE)
  expect(result.matched).toBeGreaterThan(0)
  expect(result.others).toBeGreaterThan(0)
  expect(result.wrong).toEqual([])
})
