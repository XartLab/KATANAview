import { describe, expect, it } from 'vitest'
import { PriceScale } from './price-scale'
import { drawMain, drawOverlay, formatCountdown, withAlpha, type Frame } from './render'
import { TimeScale } from './time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions } from './types'

// 记录型画布：只记调用，不画像素。用来断言「画了什么、用什么颜色」。
type Call = { op: string; args: unknown[]; fill?: unknown; stroke?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      if (key === 'createLinearGradient') return () => ({ addColorStop() {} })
      return (...args: unknown[]) => calls.push({ op: key, args, fill: target.fillStyle, stroke: target.strokeStyle })
    },
    set(target, key: string, value) { target[key] = value; return true },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const MIN = 60_000
const bars: Bar[] = [
  { time: 0, open: 100, high: 110, low: 95, close: 108, volume: 10 },
  { time: MIN, open: 108, high: 109, low: 90, close: 92, volume: 30 },
  { time: 2 * MIN, open: 92, high: 100, low: 91, close: 99, volume: 20 },
]

function frame(patch: Partial<ChartOptions> = {}, now = 2 * MIN + 15_000): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, { intervalMs: MIN, timeZone: 'utc', ...patch })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(300)
  price.autoFit(90, 110, 108)
  return { bars, time, price, options, precision: 2, now, layout: { width: 460, height: 328, paneWidth: 400, paneHeight: 300, axisWidth: 60, axisHeight: 28, dpr: 1 } }
}

describe('主层', () => {
  it('蜡烛：涨跌各用自己的颜色画实体', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame())
    const fills = calls.filter((call) => call.op === 'fillRect').map((call) => call.fill)
    expect(fills).toContain(DEFAULT_OPTIONS.colors.up)
    expect(fills).toContain(DEFAULT_OPTIONS.colors.down)
  })

  it('现价标签带倒计时', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame())
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toContain('99.00')
    expect(texts).toContain('00:45')
  })

  it('关掉倒计时就只有价格', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, frame({ lastPrice: { line: true, label: 'both', countdown: false } }))
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).not.toContain('00:45')
  })

  it('没有数据时只画背景', () => {
    const { ctx, calls } = recorder()
    drawMain(ctx, { ...frame(), bars: [] })
    expect(calls.map((call) => call.op)).toEqual(['fillRect'])
  })

  it('每种图型都能画，不抛错', () => {
    for (const seriesType of ['candles', 'hollow', 'heikinAshi', 'bars', 'volumeBars', 'columns', 'highLow', 'line', 'lineMarkers', 'step', 'hlcArea', 'area', 'baseline'] as const) {
      const { ctx, calls } = recorder()
      drawMain(ctx, frame({ seriesType }))
      expect(calls.length, seriesType).toBeGreaterThan(5)
    }
  })
})

describe('十字线层', () => {
  it('价格标签与完整时间', () => {
    const { ctx, calls } = recorder()
    drawOverlay(ctx, frame(), { index: 1, y: 150 })
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])
    expect(texts).toContain('1970-01-01 周四 00:01')
    expect(texts.some((text) => /^\d+\.\d{2}$/.test(String(text)))).toBe(true)
  })

  it('隐藏模式只清空', () => {
    const { ctx, calls } = recorder()
    drawOverlay(ctx, frame({ crosshair: { mode: 'hidden' } }), { index: 1, y: 150 })
    expect(calls.map((call) => call.op)).toEqual(['clearRect'])
  })
})

describe('小工具', () => {
  it('倒计时格式', () => {
    expect(formatCountdown(45_000)).toBe('00:45')
    expect(formatCountdown(3_725_000)).toBe('1:02:05')
  })

  it('颜色加透明度', () => {
    expect(withAlpha('#5bd36b', 0.5)).toBe('rgba(91,211,107,0.5)')
    expect(withAlpha('rgba(1, 2, 3, 0.9)', 0.2)).toBe('rgba(1,2,3,0.2)')
  })
})
