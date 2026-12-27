// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// 一字板（开高低收同价，A 股涨停、跌停封死）：读画布像素断言。
// 1. 画成至少 3 个 CSS 像素高、跟别的实体同宽的横条（不是一条淡痕）；
// 2. 颜色跟参考昨收比（这里是日线、跟上一根收盘）：涨停一字涨色、跌停一字跌色（开收比永远是平的，原来一律画涨色）；
// 3. 正好落在现价线上（最后一根的收盘就是现价）也看得见：现价线用蓝色，横条所在行里它左右各让开一段，横条那一段一个蓝像素都不许有，再远一点的地方线还在。

const UP = [255, 0, 0]
const DOWN = [0, 255, 0]

type Probe = { run: number; bodyRun: number; rows: number; blue: number; far: number; dpr: number; color: number[] }

async function probe(page: import('@playwright/test').Page, flatAt: number): Promise<Probe> {
  await open(page, {
    volume: { visible: false },
    maxima: 'off',
    limitBoard: true,
    dayBars: true,
    colors: { up: '#ff0000', down: '#00ff00', lastPrice: '#0000ff' },
    lastPrice: { momentum: false },
  })
  return page.evaluate(async (flatAt): Promise<Probe> => {
    const UP = [255, 0, 0]
    const DOWN = [0, 255, 0]
    const LINE = [0, 0, 255]
    const chart = window.harness.chart!
    // 20 根：价格在 100 上下来回，倒数第二根是实体清楚的涨柱（101 → 105，收 105），最后一根一字。
    const bars = Array.from({ length: 20 }, (_, k) => ({
      time: window.harness.history[window.harness.history.length - 20 + k].time,
      open: 100 + (k % 3),
      high: 108,
      low: 96,
      close: 100 + ((k + 1) % 3),
      volume: 10,
    }))
    bars[18] = { ...bars[18], open: 101, high: 106, low: 100, close: 105 }
    bars[19] = { time: bars[19].time, open: flatAt, high: flatAt, low: flatAt, close: flatAt, volume: 10 }
    chart.mainSeries().setData(bars)
    await window.harness.frames(4)
    const canvas = chart.screenshot()
    const g = canvas.getContext('2d')!
    const dpr = canvas.width / chart.element.clientWidth
    const near = (data: Uint8ClampedArray, at: number, rgb: number[]) =>
      rgb.every((v, k) => Math.abs(data[at + k] - v) < 40)
    const rowOf = (price: number) => Math.round(chart.priceToCoordinate(price)! * dpr)
    const xOf = (k: number) => Math.round(chart.logicalToCoordinate(k)! * dpr)
    // 一行里围着 x 的连续像素有多长：同色（rgb 给了）或不是底色（没给，连描边一起算）。
    const BACKGROUND = [20, 19, 17]
    const run = (y: number, x: number, rgb?: number[]) => {
      const row = g.getImageData(0, y, canvas.width, 1).data
      const inside = (at: number) => (rgb ? near(row, at * 4, rgb) : !near(row, at * 4, BACKGROUND))
      let left = x
      while (left > 0 && inside(left)) left--
      let right = x
      while (right < canvas.width - 1 && inside(right)) right++
      return right - left - 1
    }
    const x = xOf(19)
    const y = rowOf(flatAt)
    // 横条在哪些行：围着现价 y 上下各看 6 行，中心列是涨 / 跌色的行。
    const probeColor = flatAt > 105 ? UP : DOWN
    let rows = 0
    let blue = 0
    let far = 0
    let first = -1
    for (let dy = -6; dy <= 6; dy++) {
      const pixel = g.getImageData(x, y + dy, 1, 1).data
      if (near(pixel, 0, probeColor)) {
        rows++
        if (first < 0) first = y + dy
        const row = g.getImageData(0, y + dy, canvas.width, 1).data
        const width = run(y + dy, x, probeColor)
        for (let at = Math.max(0, x - Math.floor(width / 2)); at < x + Math.floor(width / 2); at++)
          if (near(row, at * 4, LINE)) blue++
        const half = Math.floor(width / 2)
        for (let at = Math.max(0, x - half - 80 * dpr); at < x - half - 4 * dpr; at++)
          if (near(row, at * 4, LINE)) far++
      }
    }
    return {
      run: first < 0 ? 0 : run(first, x),
      bodyRun: run(rowOf(103), xOf(18)),
      rows,
      blue,
      far,
      dpr,
      color: probeColor,
    }
  }, flatAt)
}

test('涨停一字：涨色横条，至少 3 个 CSS 像素高、跟别的实体同宽，压在现价线上也看得见', async ({ page }) => {
  const result = await probe(page, 115)
  expect(result.color).toEqual(UP)
  expect(result.rows).toBeGreaterThanOrEqual(Math.ceil(3 * result.dpr))
  expect(Math.abs(result.run - result.bodyRun)).toBeLessThanOrEqual(2)
  expect(result.blue).toBe(0)
  expect(result.far).toBeGreaterThan(0)
})

test('跌停一字：跌色横条（不是涨色）', async ({ page }) => {
  const result = await probe(page, 95)
  expect(result.color).toEqual(DOWN)
  expect(result.rows).toBeGreaterThanOrEqual(Math.ceil(3 * result.dpr))
  expect(Math.abs(result.run - result.bodyRun)).toBeLessThanOrEqual(2)
  expect(result.blue).toBe(0)
  expect(result.far).toBeGreaterThan(0)
})
