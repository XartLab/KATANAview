// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// 密集 K 线简化（#1407）：每根约 0.5 px 宽（一个像素列里挤着两三根）时按像素列合并，每列取这一列那些 K 线的最高、最低价，
// 涨跌色按这一列第一根的开盘和最后一根的收盘定。数据是录下的 BTCUSDT 1 分钟行情。
// 读画布像素：选几列，找这一列上被涨跌色染到的最上一行和最下一行，跟那几根的最高、最低价换算出的 y 比（±1 设备像素）。
// 选的都是几根涨跌不一的列：合并后整列只有一种颜色（按这一列第一根的开盘和最后一根的收盘定）；关掉合并、每根各画各的时，
// 一列里会同时染到涨色和跌色，这条会红。上下沿本身合并前后画面一样（合并不改高低范围），所以颜色是这条里区分得出的那部分。

test('每根约 0.5px 时按像素列合并：上下沿等于这一列几根的最高、最低价换算出的 y，颜色按开盘和收盘定', async ({
  page,
}) => {
  await open(
    page,
    { volume: { visible: false }, maxima: 'off', lastPrice: { line: false, label: 'off', momentum: false } },
    { spacing: 0.5 },
  )
  const result = await page.evaluate(async () => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    await window.harness.frames(3)
    const canvas = chart.screenshot()
    const g = canvas.getContext('2d')!
    const dpr = canvas.width / chart.element.clientWidth
    const wick = Math.max(1, Math.round(dpr))
    const hex = (text: string) => [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16))
    const up = hex('#5bd36b')
    const down = hex('#ff5a5a')
    const near = (pixel: Uint8ClampedArray, color: number[]) =>
      Math.abs(pixel[0] - color[0]) < 12 && Math.abs(pixel[1] - color[1]) < 12 && Math.abs(pixel[2] - color[2]) < 12
    const range = chart.visibleLogicalRange()!
    // 按「影线那么宽的一格」把可见的柱分组（跟画法一样：设备像素的列取整后除以影线宽）。
    const groups = new Map<number, number[]>()
    for (
      let k = Math.max(1, Math.ceil(range.from) + 20);
      k <= Math.min(bars.length - 1, Math.floor(range.to) - 20);
      k++
    ) {
      const cell = Math.floor(Math.round(chart.logicalToCoordinate(k)! * dpr) / wick)
      groups.set(cell, [...(groups.get(cell) ?? []), k])
    }
    // 涨跌不一的列：这一列里既有收盘不低于开盘的柱，也有收盘低于开盘的柱。
    const mixed = (ks: number[]) =>
      ks.some((k) => bars[k].close >= bars[k].open) && ks.some((k) => bars[k].close < bars[k].open)
    const columns = [...groups.entries()].filter(([, ks]) => ks.length >= 2 && mixed(ks))
    const picks = [0.1, 0.3, 0.5, 0.7, 0.9].map((at) => columns[Math.floor(columns.length * at)])
    const out: { cell: number; bars: number; top: number[]; bottom: number[]; wrongColor: number; want: string }[] = []
    for (const [cell, ks] of picks) {
      const high = Math.max(...ks.map((k) => bars[k].high))
      const low = Math.min(...ks.map((k) => bars[k].low))
      // 价格换成设备像素的 y：线画在 [round(y(high)), round(y(low)))。
      const wantTop = Math.round(chart.priceToCoordinate(high)! * dpr)
      const wantBottom = Math.round(chart.priceToCoordinate(low)! * dpr)
      const x = cell * wick
      const column = g.getImageData(x, 0, 1, canvas.height).data
      let top = -1
      let bottom = -1
      const first = bars[ks[0]]
      const last = bars[ks[ks.length - 1]]
      const want = last.close >= first.open ? 'up' : 'down'
      let wrongColor = 0
      for (let y = 0; y < canvas.height; y++) {
        const pixel = column.subarray(y * 4, y * 4 + 4)
        const isUp = near(pixel, up)
        if (!isUp && !near(pixel, down)) continue
        if (top < 0) top = y
        bottom = y + 1
        if ((isUp ? 'up' : 'down') !== want) wrongColor++
      }
      out.push({
        cell,
        bars: ks.length,
        top: [top, wantTop],
        bottom: [bottom, wantBottom],
        wrongColor,
        want,
      })
    }
    return out
  })
  expect(result.length).toBe(5)
  for (const column of result) {
    expect(column.bars).toBeGreaterThanOrEqual(2)
    expect(Math.abs(column.top[0] - column.top[1]), `列 ${column.cell} 上沿`).toBeLessThanOrEqual(1)
    expect(Math.abs(column.bottom[0] - column.bottom[1]), `列 ${column.cell} 下沿`).toBeLessThanOrEqual(1)
    expect(column.wrongColor, `列 ${column.cell} 里不是「${column.want}」色的像素`).toBe(0)
  }
})
