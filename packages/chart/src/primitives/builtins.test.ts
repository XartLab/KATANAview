import { describe, expect, it } from 'vite-plus/test'
import { builtinPrimitives } from './builtins'
import { momentumPrimitive } from './momentum'
import { pulsePrimitive } from './pulse'
import { PriceScale } from '../model/price-scale'
import type { Frame } from '../render/frame'
import { drawOverlay } from '../render/overlay-layer'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions } from '../model/types'

type Call = { op: string; args: unknown[] }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const MIN = 60_000
const series = (last: number): Bar[] => [
  { time: 0, open: 100, high: 110, low: 90, close: 105, volume: 1 },
  { time: MIN, open: 105, high: 106, low: 95, close: 100, volume: 1 },
  { time: 2 * MIN, open: 100, high: Math.max(100, last), low: Math.min(100, last), close: last, volume: 1 },
]

function frame(bars: Bar[], patch: Partial<ChartOptions>, clock: number, primitives: Frame['primitives']): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, patch)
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
    now: clock,
    clock,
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

describe('内置可画层', () => {
  it('四个内置：极值、最高最低、动量箭头（顶层）、脉冲（顶层）', () => {
    expect(builtinPrimitives().map((item) => item.layer ?? 'normal')).toEqual(['normal', 'normal', 'top', 'top'])
  })

  it('动量箭头：价格跳过可见范围 1% 后在最新 K 线右侧画两个折线，还在动；关掉选项不画', () => {
    const arrows = momentumPrimitive()
    drawOverlay(recorder().ctx, frame(series(100), {}, 0, [arrows]), null)
    const { ctx, calls } = recorder()
    let view = frame(series(104), {}, 16, [arrows])
    for (let clock = 16; clock <= 320; clock += 16) {
      view = frame(series(104), {}, clock, [arrows])
      drawOverlay(ctx, view, null)
    }
    const last = calls.slice(calls.map((call) => call.op).lastIndexOf('save'))
    expect(last.filter((call) => call.op === 'stroke')).toHaveLength(2)
    expect(
      Math.min(...last.filter((call) => call.op === 'moveTo').map((call) => call.args[0] as number)),
    ).toBeGreaterThan(view.time.xOf(2))
    expect(arrows.animating!(320)).toBe(true)
    const off = momentumPrimitive()
    const quiet = recorder()
    for (const [clock, close] of [
      [0, 100],
      [16, 104],
      [200, 104],
    ])
      drawOverlay(
        quiet.ctx,
        frame(series(close), { lastPrice: { ...DEFAULT_OPTIONS.lastPrice, momentum: false } }, clock, [off]),
        null,
      )
    expect(quiet.calls.filter((call) => call.op === 'stroke')).toHaveLength(0)
  })

  it('脉冲：线类图在最新一点画圈、一直在动；蜡烛图不画', () => {
    const pulse = pulsePrimitive()
    const line = recorder()
    drawOverlay(line.ctx, frame(series(100), { seriesType: 'line' }, 100, [pulse]), null)
    expect(line.calls.filter((call) => call.op === 'arc').length).toBeGreaterThanOrEqual(2)
    expect(pulse.animating!(100)).toBe(true)
    const candles = recorder()
    const quiet = pulsePrimitive()
    drawOverlay(candles.ctx, frame(series(100), {}, 100, [quiet]), null)
    expect(candles.calls.filter((call) => call.op === 'arc')).toHaveLength(0)
    expect(quiet.animating!(100)).toBe(false)
  })
})
