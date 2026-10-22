// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from '../model/chart-model'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial } from '../model/types'
import { tickCandidates, type Frame } from './frame'
import { drawMain } from './main-layer'
import { drawOverlay } from './overlay-layer'

// 类目轴：类目按次序编号当 Bar.time，timeFormatter 把编号写成类目名，图型 histogram 从零线起画柱。

const NAMES = ['周一', '周二', '周三', '周四', '周五']
const VALUES = [30, -20, 0, 50, -40]
const bars: Bar[] = VALUES.map((value, time) => ({
  time,
  open: 0,
  high: Math.max(0, value),
  low: Math.min(0, value),
  close: value,
  volume: 0,
}))

type Call = { op: string; args: unknown[]; fill?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      return (...args: unknown[]) => calls.push({ op: key, args, fill: target.fillStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

function frame(patch: DeepPartial<ChartOptions> = {}): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    seriesType: 'histogram',
    intervalMs: null,
    timeZone: 'utc',
    volume: { visible: false },
    timeScale: { barSpacing: 60, rightOffset: 0 },
    ...patch,
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(300)
  price.autoFit(-50, 60, 0)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 1_000_000,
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
  }
}

const formatter = (time: number) => NAMES[time] ?? ''

describe('类目轴', () => {
  it('histogram 的柱从零线起：正的往上涨色，负的往下跌色，零线上的值也留 1 像素', () => {
    const view = frame()
    const { ctx, calls } = recorder()
    drawMain(ctx, view)
    const { up, down } = view.options.colors
    const columns = calls.filter((call) => call.op === 'fillRect' && (call.fill === up || call.fill === down))
    expect(columns).toHaveLength(VALUES.length)
    const zero = view.price.yOf(0)
    columns.forEach((call, index) => {
      const [, y, , height] = call.args as number[]
      const value = VALUES[index]
      expect(call.fill).toBe(value < 0 ? down : up)
      if (value > 0) expect(y + height).toBeCloseTo(zero, 0)
      if (value < 0) expect(y).toBeCloseTo(zero, 0)
      expect(height).toBeGreaterThanOrEqual(1)
    })
  })

  it('时间刻度文字写类目名，不写日期', () => {
    const labels = tickCandidates(frame({ timeFormatter: formatter })).time.map((tick) => tick.label)
    expect(labels).toContain('周一')
    expect(labels.every((label) => NAMES.includes(label))).toBe(true)
    const plain = tickCandidates(frame()).time.map((tick) => tick.label)
    expect(plain.some((label) => NAMES.includes(label))).toBe(false)
  })

  it('十字线的时间标签写类目名，没有「多久之前」那一行', () => {
    const texts = (patch: DeepPartial<ChartOptions>) => {
      const { ctx, calls } = recorder()
      drawOverlay(ctx, frame(patch), { index: 3, y: 100 })
      return calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))
    }
    const named = texts({ timeFormatter: formatter })
    expect(named).toContain('周四')
    expect(named.some((text) => /前|ago/.test(text))).toBe(false)
    expect(texts({}).some((text) => /前|ago/.test(text))).toBe(true)
  })

  it('价格轴一定含零线：全是正的 histogram 也从 0 起，别的图型只看数据', () => {
    const extent = (seriesType: 'histogram' | 'line') => {
      const model = new ChartModel({ seriesType, timeScale: { barSpacing: 10, rightOffset: 0 } })
      model.time.setWidth(100)
      model.setData(bars.map((bar) => ({ ...bar, close: 10 + bar.time })))
      let seen = { low: 0, high: 0 }
      model.fit(model.display, 'snap', 100, (pane, _from, _to, range) => {
        if (pane === 'main') seen = { low: range.low, high: range.high }
      })
      return seen
    }
    expect(extent('histogram').low).toBe(0)
    expect(extent('histogram').high).toBe(14)
    expect(extent('line')).toEqual({ low: 10, high: 14 })
  })
})
