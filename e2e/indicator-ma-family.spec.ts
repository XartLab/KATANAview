// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { computeStudy, studyDef } from '../packages/chart/src/studies/registry'
import { SIM1, openPanel } from './support'

// 均线家族（#846）：指标库里的 14 个指标（对齐表 15 行，Guppy 两行共用一个）加到图上，各自画线。
// 看用户看到的：算出来的线在 K 线下标 index 处的价格 y 上，画布像素是这条线的颜色；同一根上离线 40px 的地方不是。
// 值用包里的 computeStudy 在测试这头对着页面里同一份 K 线算，所以只证明「线画出来了、画在值上」，算法对不对由 moving-averages.test.ts 手算值管。

const IDS = [
  'ama',
  'adaptive-rsi-ma',
  'bill-williams-ma',
  'block-ma',
  'gmma',
  'moving-median',
  'skip-zeros-sma',
  'sine-wave-wma',
  't3',
  'triangular-ma',
  'zlema',
  'ma-channel',
  'ma-hamming',
  'ma-multiple',
]

type Point = { index: number; price: number; color: string; key: string }

for (const id of IDS) {
  test(`indicator-ma-family ${id}`, async ({ page }) => {
    await page.setViewportSize({ width: 1240, height: 620 })
    await openPanel(page, {
      kind: 'chart',
      symbol: SIM1,
      width: 1200,
      height: 600,
      settings: { timeframe: 'M1' },
      layers: [{ id, ref: id, hidden: false }],
    })
    await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 120, undefined, {
      timeout: 20_000,
    })
    const bars = await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars())
    const output = computeStudy(studyDef(id)!, bars)
    const range = await page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange()!)
    const first = Math.ceil(range.from) + 8
    const last = Math.min(bars.length - 3, Math.floor(range.to) - 3)
    const points: Point[] = []
    for (const plot of output.plots) {
      const shift = plot.offset ?? 0
      for (let k = 0; k < 8; k++) {
        const index = first + Math.round(((last - first) * k) / 7)
        const value = plot.values[index - shift]
        if (value !== null && value !== undefined)
          points.push({ index, price: value, color: plot.color, key: plot.key })
      }
    }
    expect(points.length, '这个指标在可见范围里要有值').toBeGreaterThan(6)

    const hits = (offset: number) =>
      page.evaluate(
        ({ points, offset }) => {
          const chart = window.panelHarness.chart()!
          const canvas = chart.screenshot()
          const scale = canvas.width / chart.element.clientWidth
          const g = canvas.getContext('2d')!
          const parse = (color: string) => {
            const probe = document.createElement('canvas').getContext('2d')!
            probe.fillStyle = '#000'
            probe.fillStyle = color
            probe.fillRect(0, 0, 1, 1)
            return [...probe.getImageData(0, 0, 1, 1).data]
          }
          return points.map((point) => {
            const x = Math.round(chart.logicalToCoordinate(point.index)! * scale)
            const y = Math.round((chart.priceToCoordinate(point.price)! + offset) * scale)
            const want = parse(point.color)
            const box = g.getImageData(x - 3, y - 3, 7, 7).data
            let best = 255
            for (let p = 0; p < box.length; p += 4)
              best = Math.min(
                best,
                Math.max(Math.abs(box[p] - want[0]), Math.abs(box[p + 1] - want[1]), Math.abs(box[p + 2] - want[2])),
              )
            return best < 40
          })
        },
        { points, offset },
      )
    await expect
      .poll(async () => (await hits(0)).filter(Boolean).length / points.length, { timeout: 5_000 })
      .toBeGreaterThan(0.7)
    const off = (await hits(40)).filter(Boolean).length / points.length
    expect(off, '离线 40px 的地方不应该是线的颜色').toBeLessThan(0.3)
  })
}
