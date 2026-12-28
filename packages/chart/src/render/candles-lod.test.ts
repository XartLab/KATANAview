// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar } from '../model/types'
import { candleShape, wickWidth } from './candle-geometry'
import { candleDetail, drawCandlesLod } from './candles-lod'
import { drawCandles } from './candles'
import type { Frame } from './frame'

// 记录型画布：只记 rect 与填色。dpr 1，所以 y 就是 price.yOf 取整（价格轴自动留了上下边距，测试里用同一个 yOf 换算）。
function recorder() {
  const fills: { color: unknown; rects: number[][] }[] = []
  let path: number[][] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'beginPath') return () => (path = [])
      if (key === 'rect') return (...args: number[]) => path.push(args)
      if (key === 'roundRect') return (...args: number[]) => path.push(args)
      if (key === 'fill') return () => fills.push({ color: target.fillStyle, rects: path })
      return () => {}
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, fills }
}

function frameOf(bars: Bar[], spacing: number, firstX?: number): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {})
  const time = new TimeScale({ barSpacing: spacing, rightOffset: 0, minBarSpacing: 0.1, maxBarSpacing: 60 })
  time.setWidth(400)
  time.setCount(bars.length)
  // firstX：把第 0 根摆在这个 x（让几根正好落在同一个像素列里）。
  if (firstX !== undefined) time.setRightOffset(time.rightOffset - (firstX - time.xOf(0)) / spacing)
  const price = new PriceScale(options.priceScale)
  price.setHeight(100)
  price.autoFit(0, 100, 50)
  price.ease(1000)
  return {
    bars,
    time,
    price,
    options,
    layout: {
      width: 460,
      height: 128,
      paneWidth: 400,
      paneHeight: 100,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  } as unknown as Frame
}

const bar = (index: number, open: number, high: number, low: number, close: number): Bar => ({
  time: index * 60_000,
  open,
  high,
  low,
  close,
  volume: 1,
})

describe('密集 K 线简化（#1407）：每根窄于 3px 只画影线，窄于 1px 按像素列合并', () => {
  it('档位：3px 以上整根画，1 到 3px 只画影线，不到 1px 按列合并', () => {
    expect(candleDetail(8)).toBe('full')
    expect(candleDetail(3)).toBe('full')
    expect(candleDetail(2.99)).toBe('wicks')
    expect(candleDetail(1)).toBe('wicks')
    expect(candleDetail(0.99)).toBe('columns')
    expect(candleDetail(0.5)).toBe('columns')
  })

  it('只画影线：每根一条竖线，从最高到最低，没有比影线宽的实体', () => {
    // 间距 2：每根的 x 隔 2 像素，各占一条线。三根的最高、最低价各自换成 y，线从最高价的 y 画到最低价的 y。
    const data = [bar(0, 30, 80, 20, 70), bar(1, 55, 60, 40, 45), bar(2, 15, 30, 10, 25)]
    const { ctx, fills } = recorder()
    const frame = frameOf(data, 2)
    drawCandles(ctx, frame, { from: 0, to: 2, volume: 0 }, false)
    const rects = fills.flatMap((fill) => fill.rects)
    expect(rects).toHaveLength(3)
    for (const [, , width] of rects) expect(width).toBe(1)
    const { price } = frame
    // 同色的进同一条路径，所以记下来的顺序是按颜色排的；按线的上端排一下再比。
    const byTop = (a: number[], b: number[]) => a[0] - b[0]
    expect(rects.map(([, y, , height]) => [y, y + height]).sort(byTop)).toEqual(
      data.map((item) => [Math.round(price.yOf(item.high)), Math.round(price.yOf(item.low))]).sort(byTop),
    )
  })

  it('按列合并：一列里几根并成一条，取这列的最高与最低，涨跌色按这列第一根的开盘和最后一根的收盘', () => {
    // 间距 0.25：第 0..3 根摆在 x = 99.6、99.85、100.1、100.35，四舍五入都在第 100 列；第 4..7 根在 100.6 到 101.35，都在第 101 列。第 0..3 根：开盘 50 → 最后收盘 60（涨），最高 90、最低 10。
    // 第 4..7 根：开盘 50 → 最后收盘 40（跌，尽管中间有一根收得比开盘高），最高 70、最低 30。
    const data = [
      bar(0, 50, 60, 45, 55),
      bar(1, 55, 90, 50, 52),
      bar(2, 52, 58, 10, 20),
      bar(3, 20, 62, 15, 60),
      bar(4, 50, 55, 45, 52),
      bar(5, 52, 70, 50, 65),
      bar(6, 65, 66, 30, 35),
      bar(7, 35, 40, 32, 40),
    ]
    const options = mergeOptions(DEFAULT_OPTIONS, {})
    const frame = frameOf(data, 0.25, 99.6)
    const { ctx, fills } = recorder()
    drawCandlesLod(ctx, frame, { from: 0, to: 7 }, 'columns', false)
    const byColor = (color: string) => fills.filter((fill) => fill.color === color).flatMap((fill) => fill.rects)
    const up = byColor(options.colors.upWick)
    const down = byColor(options.colors.downWick)
    expect(up).toHaveLength(1)
    expect(down).toHaveLength(1)
    // 涨的那列：最高 90、最低 10；跌的那列：最高 70、最低 30。
    const span = (rect: number[]) => [rect[1], rect[1] + rect[3]]
    const rows = (high: number, low: number) => [Math.round(frame.price.yOf(high)), Math.round(frame.price.yOf(low))]
    expect(span(up[0])).toEqual(rows(90, 10))
    expect(span(down[0])).toEqual(rows(70, 30))
  })

  it('3px 以上照旧画实体', () => {
    const data = [bar(0, 30, 80, 20, 70)]
    const { ctx, fills } = recorder()
    drawCandles(ctx, frameOf(data, 8), { from: 0, to: 0, volume: 0 }, false)
    const widths = fills.flatMap((fill) => fill.rects.map((rect) => rect[2]))
    expect(Math.max(...widths)).toBeGreaterThan(1)
  })

  it('一字板简化档纵坐标与整根画法完全一致，不二次取整偏移 1px', () => {
    const data = [bar(0, 40, 40, 40, 40), bar(1, 50.53, 50.53, 50.53, 50.53)]
    for (const dpr of [1, 1.5, 2]) {
      const frame = frameOf(data, 2)
      frame.options.limitBoard = true
      frame.layout.dpr = dpr
      const { ctx, fills } = recorder()
      drawCandlesLod(ctx, frame, { from: 1, to: 1 }, 'wicks', false)
      const rect = fills.flatMap((fill) => fill.rects)[0]!
      const rawY = frame.price.yOf(50.53) * dpr
      const full = candleShape(
        0,
        { open: rawY, high: rawY, low: rawY, close: rawY },
        7,
        wickWidth(dpr),
        0,
        dpr,
        undefined,
        true,
      )
      expect(rect[1]).toBe(full.body.y)
      expect(rect[3]).toBe(full.body.height)
    }
  })
})
