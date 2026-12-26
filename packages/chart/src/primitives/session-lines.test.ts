// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type DeepPartial, type ChartOptions } from '../model/types'
import type { Frame } from '../render/frame'
import { drawMain } from '../render/main-layer'
import { prevClosePrimitive } from './prev-close'
import { sessionBreaksPrimitive } from './session-breaks'
import { tradeGapsPrimitive } from './trade-gaps'

type Call = { op: string; args: unknown[]; stroke?: unknown; fill?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args, stroke: target.strokeStyle, fill: target.fillStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const HOUR = 3_600_000
const utc = (text: string) => Date.parse(`${text}Z`)
// 10-14 的 22、23 点，10-15 的 0、1、2 点：日界在第 2 根前面。
const bars: Bar[] = [
  '2026-10-14T22:00',
  '2026-10-14T23:00',
  '2026-10-15T00:00',
  '2026-10-15T01:00',
  '2026-10-15T02:00',
].map((text, index) => ({ time: utc(text), open: 100, high: 110, low: 90, close: 101 + index, volume: 1 }))

/** 现价线、现价标签、极值都关掉：画面上剩下的竖线、横线、标签就是被测的这个可画层的。 */
function frame(primitives: Frame['primitives'], patch: DeepPartial<ChartOptions> = {}): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    maxima: 'off',
    lastPrice: { ...DEFAULT_OPTIONS.lastPrice, line: false, label: 'off' },
    intervalMs: HOUR,
    ...patch,
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(300)
  price.autoFit(90, 110, 100)
  return {
    bars,
    time,
    price,
    options,
    precision: 2,
    now: 0,
    layout: {
      width: 460,
      height: 328,
      paneWidth: 400,
      paneHeight: 300,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
    primitives,
  }
}

const { sessionBreak, prevClose } = DEFAULT_OPTIONS.colors
const strokes = (calls: Call[], color: string) => calls.filter((call) => call.op === 'stroke' && call.stroke === color)
const texts = (calls: Call[]) => calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])

describe('缺成交的断口', () => {
  const holed = bars.map((bar, index): Bar => (index === 1 ? { ...bar, gapAfter: true } : bar))
  const { text } = DEFAULT_OPTIONS.colors

  it('缺口两边那两根之间画一条竖线；没有缺口什么也不画', () => {
    const drawn = (list: readonly Bar[]) => {
      const { ctx, calls } = recorder()
      const view = { ...frame([tradeGapsPrimitive()]), bars: list }
      drawMain(ctx, view)
      const index = calls.findIndex((call) => call.op === 'setLineDash' && (call.args[0] as number[]).length === 2)
      return { view, calls, move: calls.slice(index).find((call) => call.op === 'moveTo'), index }
    }
    const { view, move } = drawn(holed)
    expect(move!.stroke).toBe(text)
    expect(Math.abs((move!.args[0] as number) - (view.time.xOf(1) + view.time.xOf(2)) / 2)).toBeLessThanOrEqual(1)
    expect(drawn(bars).index).toBe(-1)
  })

  it('线类图在缺口处断开，不拿一条线连过去', () => {
    const moves = (list: readonly Bar[]) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, { ...frame([], { seriesType: 'line' }), bars: list })
      const x = frame([]).time.xOf(2)
      return calls.filter((call) => call.op === 'moveTo' && Math.abs((call.args[0] as number) - x) < 0.01).length
    }
    expect(moves(bars)).toBe(0)
    expect(moves(holed)).toBe(1)
  })
})

describe('时段分隔线', () => {
  it('开着：日内周期在 UTC 日界那一根的左边画一条竖线（在两根之间），颜色是 colors.sessionBreak', () => {
    const view = frame([sessionBreaksPrimitive()], { sessionBreaks: true })
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(strokes(calls, sessionBreak)).toHaveLength(1)
    const index = calls.findIndex((call) => call.op === 'stroke' && call.stroke === sessionBreak)
    const move = calls
      .slice(0, index)
      .reverse()
      .find((call) => call.op === 'moveTo')!
    const between = (view.time.xOf(1) + view.time.xOf(2)) / 2
    expect(Math.abs((move.args[0] as number) - between)).toBeLessThanOrEqual(1)
  })

  it('关着不画；日线及以上的周期不画；非时间柱（没有固定周期）照画', () => {
    const drawn = (patch: DeepPartial<ChartOptions>) => {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame([sessionBreaksPrimitive()], patch))
      return strokes(calls, sessionBreak).length
    }
    expect(drawn({ sessionBreaks: false })).toBe(0)
    expect(drawn({ sessionBreaks: true, intervalMs: 86_400_000 })).toBe(0)
    expect(drawn({ sessionBreaks: true, intervalMs: 7 * 86_400_000 })).toBe(0)
    expect(drawn({ sessionBreaks: true, intervalMs: null })).toBe(1)
    expect(drawn({ sessionBreaks: true, intervalMs: null, dayBars: true })).toBe(0)
  })
})

describe('Prev Close', () => {
  it('线与标签各自能开：线是横线在昨收的价上，标签带 Prev Close', () => {
    const drawn = (prev: 'off' | 'label' | 'line' | 'both') => {
      const view = frame([prevClosePrimitive()], { prevClose: prev })
      const { ctx, calls } = recorder()
      drawMain(ctx, view)
      return { view, calls }
    }
    expect(strokes(drawn('off').calls, prevClose)).toHaveLength(0)
    expect(texts(drawn('off').calls)).not.toContain('Prev Close')
    const line = drawn('line')
    expect(strokes(line.calls, prevClose)).toHaveLength(1)
    expect(texts(line.calls)).not.toContain('Prev Close')
    const index = line.calls.findIndex((call) => call.op === 'stroke' && call.stroke === prevClose)
    const move = line.calls
      .slice(0, index)
      .reverse()
      .find((call) => call.op === 'moveTo')!
    // 最新一根在 10-15，昨天最后一根是 10-14 23 点，收盘 102。
    expect(Math.abs((move.args[1] as number) - line.view.price.yOf(102))).toBeLessThanOrEqual(1)
    const label = drawn('label')
    expect(strokes(label.calls, prevClose)).toHaveLength(0)
    expect(texts(label.calls)).toEqual(expect.arrayContaining(['Prev Close', '102.00']))
    const both = drawn('both')
    expect(strokes(both.calls, prevClose)).toHaveLength(1)
    expect(texts(both.calls)).toContain('Prev Close')
  })

  it('名字来自 localization.labels', () => {
    const view = frame([prevClosePrimitive()], {
      prevClose: 'label',
      localization: { labels: (id) => (id === 'line.prevClose' ? '昨收' : undefined) },
    })
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(texts(calls)).toContain('昨收')
    expect(texts(calls)).not.toContain('Prev Close')
  })

  it('没有昨天（周、月这种一根跨好几天的周期）就什么也不画', () => {
    const view = frame([prevClosePrimitive()], { prevClose: 'both', intervalMs: 7 * 86_400_000 })
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    expect(strokes(calls, prevClose)).toHaveLength(0)
    expect(texts(calls)).not.toContain('Prev Close')
  })
})
