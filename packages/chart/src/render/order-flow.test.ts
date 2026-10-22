// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, PRICE_VOLUME, type Bar, type OrderFlowOptions } from '../model/types'
import type { Frame } from './frame'
import { drawOrderFlow, largeVolume, tradeSide } from './order-flow'

type Call = { op: string; args: unknown[]; fill?: unknown; stroke?: unknown }
/** 记录型画布：量字宽按每个字 6px。 */
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args, fill: target.fillStyle, stroke: target.strokeStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

/** 一笔：价、量、方向。 */
function print(index: number, price: number, volume: number, side: 'buy' | 'sell' | 'unknown'): Bar {
  const levels = new Float64Array(PRICE_VOLUME.stride)
  levels.set([price, volume, 1, side === 'buy' ? volume : 0, side === 'sell' ? volume : 0])
  return {
    time: index,
    open: price,
    high: price,
    low: price,
    close: price,
    volume,
    buyVolume: side === 'buy' ? volume : 0,
    priceVolumes: levels,
  }
}

// 平均量 (1 + 1 + 12 + 1 + 1) ÷ 5 = 3.2，5 倍是 16：自动时没有大单；门槛 10 时第三笔是大单。
const bars = [
  print(0, 100, 1, 'buy'),
  print(1, 101, 1, 'sell'),
  print(2, 102, 12, 'buy'),
  print(3, 101, 1, 'unknown'),
  print(4, 100, 1, 'buy'),
]

function frame(flow: Partial<OrderFlowOptions> = {}): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    seriesType: 'orderFlow',
    timeScale: { barSpacing: 20, rightOffset: 0 },
    orderFlow: flow,
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(98, 104, 101)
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

const extent = { from: 0, to: 4 }

describe('Order Flow 的画法（照 ATAS 的 Order Flow Indicator）', () => {
  it('方向按主动买卖；大单门槛给了就用，0 时是平均量的 5 倍', () => {
    expect(bars.map(tradeSide)).toEqual([1, -1, 1, 0, 1])
    expect(largeVolume(bars, 0, 4, 0)).toBe(16)
    expect(largeVolume(bars, 0, 4, 10)).toBe(10)
  })

  it('先按先后把各笔的价连成线，再在每笔的第一个价上画小点，颜色按方向', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawOrderFlow(ctx, f, extent)
    const points = calls.filter((call) => call.op === 'moveTo' || call.op === 'lineTo').map((call) => call.args)
    expect(points).toEqual(bars.map((bar, index) => [Math.round(f.time.xOf(index)), Math.round(f.price.yOf(bar.open))]))
    const dots = calls.filter((call) => call.op === 'arc')
    expect(dots.map((call) => [call.args[2], call.fill])).toEqual([
      [2, '#5bd36b'],
      [2, '#ff5a5a'],
      [2, '#5bd36b'],
      [2, '#8f887a'],
      [2, '#5bd36b'],
    ])
  })

  it('到门槛的画成大圆、写上量：直径是字宽加 size，描一圈背景色；小单可以不画、线可以不连', () => {
    const { ctx, calls } = recorder()
    const f = frame({ minVolume: 10, small: false, line: false })
    drawOrderFlow(ctx, f, extent)
    const arcs = calls.filter((call) => call.op === 'arc')
    // 「12」两个字 12px，字高 11px，取大的再加 10
    expect(arcs.map((call) => [call.args[0], call.args[2]])).toEqual([[Math.round(f.time.xOf(2)), 11]])
    expect(calls.find((call) => call.op === 'fillText')!.args.slice(0, 1)).toEqual(['12'])
    expect(calls.some((call) => call.op === 'stroke' && call.stroke === f.options.colors.background)).toBe(true)
    expect(calls.some((call) => call.op === 'lineTo')).toBe(false)
  })

  it('方块：小点、大单都画成方块', () => {
    const { ctx, calls } = recorder()
    drawOrderFlow(ctx, frame({ shape: 'rectangles', minVolume: 10 }), extent)
    expect(calls.filter((call) => call.op === 'arc')).toEqual([])
    expect(calls.filter((call) => call.op === 'fillRect').length).toBe(4)
    expect(calls.filter((call) => call.op === 'rect').length).toBe(1)
  })
})
