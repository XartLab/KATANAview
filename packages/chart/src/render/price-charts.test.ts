// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type SeriesType } from '../model/types'
import type { Frame } from './frame'
import { KAGI_WIDTH, drawKagi, drawLineBreak, drawPointFigure } from './price-charts'

type Call = { op: string; args: number[]; fill?: unknown; stroke?: unknown }
/** 记录型画布：每次调用记下操作、参数和当时的填充 / 描边色。 */
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      return (...args: number[]) => calls.push({ op: key, args, fill: target.fillStyle, stroke: target.strokeStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const bar = (
  index: number,
  open: number,
  close: number,
  box?: number,
  kagi?: { yang: boolean; turn?: number },
): Bar => ({
  time: index,
  open,
  high: Math.max(open, close),
  low: Math.min(open, close),
  close,
  volume: 1,
  ...(box === undefined ? {} : { box }),
  ...kagi,
})

function frame(seriesType: SeriesType, bars: readonly Bar[], low = 70, high = 140): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, { seriesType, timeScale: { barSpacing: 20, rightOffset: 0 } })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(low, high, (low + high) / 2)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 0,
    layout: {
      width: 460,
      height: 228,
      paneWidth: 400,
      paneHeight: 200,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const UP = '#5bd36b'
const DOWN = '#ff5a5a'

describe('价格型柱的画法', () => {
  it('Line break：方块不带影线，涨色 / 跌色，从开价到收价，相邻两块只隔 1 个像素', () => {
    const bars = [bar(0, 100, 110), bar(1, 110, 90), bar(2, 100, 120)]
    const f = frame('lineBreak', bars)
    const { ctx, calls } = recorder()
    drawLineBreak(ctx, f, { from: 0, to: 2 })
    // 每块一个外框（边框色，默认同填充色）；颜色相同时不再画内层。
    const blocks = calls.filter((call) => call.op === 'fillRect')
    expect(blocks.map((call) => call.fill)).toEqual([UP, DOWN, UP])
    blocks.forEach((call, index) => {
      const [, y, , height] = call.args
      expect(y).toBeCloseTo(f.price.yOf(Math.max(bars[index].open, bars[index].close)), 6)
      expect(height).toBeCloseTo(Math.abs(f.price.yOf(bars[index].close) - f.price.yOf(bars[index].open)), 6)
    })
    const gap = blocks[1].args[0] - (blocks[0].args[0] + blocks[0].args[2])
    expect(gap).toBe(1)
  })

  it('Kagi：粗细和颜色按阴阳不按方向，中途换粗细的线在换的价位上分两段；接着上一条的线才画水平连线，连线用这条线起点那一段的阴阳', () => {
    const bars = [
      bar(0, 100, 108, undefined, { yang: true }),
      // 往下但还是阳（没破前腰）：粗、涨色。
      bar(1, 108, 99, undefined, { yang: true }),
      // 往上，从阴起步，在 104 超过前肩变阳：99→104 细跌色，104→110 粗涨色。
      bar(2, 99, 110, undefined, { yang: true, turn: 104 }),
      // 隔天的一条（开价不等于上一条的收价，没有连线），阴。
      bar(3, 200, 190, undefined, { yang: false }),
    ]
    const f = frame('kagi', bars, 90, 215)
    const { ctx, calls } = recorder()
    drawKagi(ctx, f, { from: 0, to: 3 })
    const rects = calls.filter((call) => call.op === 'fillRect')
    const height = (from: number, to: number) => Math.abs(f.price.yOf(to) - f.price.yOf(from))
    const gap = (a: number, b: number) => Math.round(f.time.xOf(b)) - Math.round(f.time.xOf(a))
    // 顺序：每条线先竖线（一段或两段）、再（有就）接上一条的水平线。
    expect(rects.map((call) => [call.fill, call.args[2], call.args[3]].join())).toEqual(
      [
        [UP, KAGI_WIDTH.yang, height(100, 108)],
        [UP, KAGI_WIDTH.yang, height(108, 99)],
        [UP, gap(0, 1), KAGI_WIDTH.yang],
        [DOWN, KAGI_WIDTH.yin, height(99, 104)],
        [UP, KAGI_WIDTH.yang, height(104, 110)],
        [DOWN, gap(1, 2), KAGI_WIDTH.yin],
        [DOWN, KAGI_WIDTH.yin, height(200, 190)],
      ].map((row) => row.join()),
    )
    // 粗细在 104 上换：细的一段到 104 为止，粗的一段从 104 起。
    expect(rects[3].args[1]).toBeCloseTo(f.price.yOf(104), 6)
    expect(rects[4].args[1] + rects[4].args[3]).toBeCloseTo(f.price.yOf(104), 6)
    // 连线落在换方向的价（99）上。
    expect(rects[5].args[1]).toBe(Math.round(f.price.yOf(99)))
  })

  it('Point & figure：涨的列每格一个 X，跌的列每格一个 O，字母在格中心；字母大小取格高与柱距里小的', () => {
    const bars = [bar(0, 100, 130, 10), bar(1, 120, 80, 10)]
    const f = frame('pointFigure', bars)
    const { ctx, calls } = recorder()
    drawPointFigure(ctx, f, { from: 0, to: 1 })
    // 第一列 100–130 三格：中心 105、115、125，每个 X 两笔交叉线（两次 moveTo、两次 lineTo）。
    const xs = calls.filter((call) => call.op === 'moveTo' && call.stroke === UP)
    expect(xs.length).toBe(6)
    const xCenters = [105, 115, 125].map((price) => f.price.yOf(price))
    const crossTops = xs.filter((_, index) => index % 2 === 0).map((call) => call.args[1])
    const half = Math.min(f.price.yOf(105) - f.price.yOf(115), f.time.barSpacing) - 1
    crossTops.forEach((top, index) => expect(top + half / 2).toBeCloseTo(xCenters[index], 6))
    // 第二列 80–120 四格：4 个 O，圆心在格中心。
    const rings = calls.filter((call) => call.op === 'arc')
    rings.forEach((call, index) => expect(call.args[1]).toBeCloseTo(f.price.yOf([85, 95, 105, 115][index]), 6))
    expect(rings).toHaveLength(4)
    expect(rings.every((call) => call.stroke === DOWN && call.args[2] === half / 2)).toBe(true)
    expect(rings.every((call) => call.args[0] === Math.round(f.time.xOf(1)))).toBe(true)
  })

  it('Point & figure：格子矮到画不出字母时整列画成一条竖线；窗格外的格不画', () => {
    const tiny = frame('pointFigure', [bar(0, 100, 130, 0.1)])
    const small = recorder()
    drawPointFigure(small.ctx, tiny, { from: 0, to: 0 })
    expect(small.calls.some((call) => call.op === 'arc' || call.op === 'moveTo')).toBe(false)
    expect(small.calls.filter((call) => call.op === 'fillRect')).toHaveLength(1)

    // 一列 1000 格、窗格只看得见一小段：只画窗格里的那些格。
    const tall = frame('pointFigure', [bar(0, 0, 1000, 1)], 480, 520)
    const visible = recorder()
    drawPointFigure(visible.ctx, tall, { from: 0, to: 0 })
    const count = visible.calls.filter((call) => call.op === 'moveTo').length / 2
    expect(count).toBeGreaterThan(30)
    expect(count).toBeLessThan(60)
  })
})
