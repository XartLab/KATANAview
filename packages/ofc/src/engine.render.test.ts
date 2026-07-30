// engine.render.test.ts —— 引擎渲染路径的无头回归。
//
// 为什么需要它：引擎是 rAF 驱动的，浏览器标签页不可见（visibilityState=hidden）时 rAF 根本不触发，
// 于是"打开页面看一眼"无法证明 draw() 还活着——引擎从应用里抽成独立包（@katana/ofc）之后尤其危险，
// 因为编译通过 + 面板挂载成功都不代表画布上真的落下了像素。
//
// 这里用一个记录型 Canvas2D 上下文替身把 draw() 的调用流水录下来，手动泵 rAF，
// 断言七个图层各自留下了痕迹（热力矩形 / 足迹格 / K线描边 / 气泡圆 / VWAP·现价线 / 轴文字 / 空态文案），
// 以及气泡上限这条既有验收铁律。不做像素快照——断言的是"画了什么"，不是"长什么样"。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import type { FootprintBar, OrderBook } from './types'

/* ---------- Canvas2D 替身 ---------- */

type Call = { fn: string; args: unknown[] }

function makeRecorder() {
  const calls: Call[] = []
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args })
    }
  const ctx = {
    // 状态属性：引擎只写不读，记成普通字段即可
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 0,
    setTransform: rec('setTransform'),
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  return { ctx, calls }
}

function makeCanvas(clientWidth = 900, clientHeight = 500) {
  const { ctx, calls } = makeRecorder()
  const listeners = new Map<string, EventListener>()
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
  }
  return { canvas, ctx, calls, listeners }
}

/* ---------- rAF / window 替身（vitest environment=node,两者都不存在） ---------- */

let pending: FrameRequestCallback | null = null

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  const g = globalThis as Record<string, unknown>
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    pending = cb
    return 1
  }
  g.cancelAnimationFrame = () => {
    pending = null
  }
  g.window = {
    devicePixelRatio: 1,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
})

afterEach(() => {
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

/* ---------- 测试数据 ---------- */

const TICK = 0.01
const T0 = 1_700_000_000

/** 造 n 根紧邻的 1 分钟足迹 bar，每根 5 个 tick 档位，POC 落在中间档 */
function makeBars(n: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  for (let i = 0; i < n; i++) {
    const base = 100 + i * 0.02
    const levels = [0, 1, 2, 3, 4].map((k) => ({
      price: Number((base + k * TICK).toFixed(4)),
      bidVolume: 10 + k,
      askVolume: 12 + k,
    }))
    const totalVolume = levels.reduce((s, l) => s + l.bidVolume + l.askVolume, 0)
    bars.push({
      time: T0 + i * 60,
      open: levels[1].price,
      high: levels[4].price,
      low: levels[0].price,
      close: levels[3].price,
      levels,
      totalVolume,
      delta: levels.reduce((s, l) => s + l.askVolume - l.bidVolume, 0),
      bidVolume: levels.reduce((s, l) => s + l.bidVolume, 0),
      askVolume: levels.reduce((s, l) => s + l.askVolume, 0),
      pocPrice: levels[2].price,
      pocVolume: levels[2].bidVolume + levels[2].askVolume,
    })
  }
  return bars
}

function makeBook(mid: number): OrderBook {
  const bids: [number, number][] = []
  const asks: [number, number][] = []
  for (let k = 1; k <= 4; k++) {
    bids.push([Number((mid - k * TICK).toFixed(4)), 100 * k])
    asks.push([Number((mid + k * TICK).toFixed(4)), 90 * k])
  }
  return { bids, asks }
}

function names(calls: Call[]): string[] {
  return calls.map((c) => c.fn)
}

function texts(calls: Call[]): string[] {
  return calls.filter((c) => c.fn === 'fillText').map((c) => String(c.args[0]))
}

/* ---------- 用例 ---------- */

describe('OrderflowChartEngine 渲染路径', () => {
  it('无数据时只画背景 + 空态文案（且文案取自 options.emptyText）', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine({ emptyText: '等待 kd-feed footprint lane…' })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    engine.setLast(100) // 触发 invalidate
    pumpFrame()

    expect(texts(calls)).toContain('等待 kd-feed footprint lane…')
    // 空态直接 return，不应画出足迹/气泡/轴刻度
    expect(names(calls)).not.toContain('arc')
    expect(names(calls)).not.toContain('strokeRect')
    engine.detach()
  })

  it('喂满数据后七个图层都落笔，且按 dpr 重设了画布后备尺寸', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(12)
    engine.setBars(bars, TICK)
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
    engine.pushPrints(
      [
        { price: bars[10].close, size: 900, side: 'buy' },
        { price: bars[10].low, size: 700, side: 'sell' },
      ],
      bars[10].time,
    )
    engine.setLast(bars[11].close)
    engine.setVwap(bars[6].close)
    pumpFrame()

    // draw() 里按 devicePixelRatio 重设后备尺寸——迁移前后一致
    expect(canvas.width).toBe(900)
    expect(canvas.height).toBe(500)

    const fns = names(calls)
    expect(fns).toContain('setTransform')
    expect(fns.filter((f) => f === 'fillRect').length).toBeGreaterThan(10) // 热力 + 足迹格 + 轴底
    expect(fns).toContain('strokeRect') // K线实体 / POC 框
    expect(fns).toContain('arc') // 大单气泡
    expect(fns).toContain('setLineDash') // VWAP / 现价虚线
    expect(texts(calls)).toContain('VWAP')
    // 价格轴刻度文字（niceSteps 产物，形如 "100.05"）
    expect(texts(calls).some((t) => /^\d+\.\d+$/.test(t))).toBe(true)
    // 时间轴刻度文字 HH:MM
    expect(texts(calls).some((t) => /^\d{2}:\d{2}$/.test(t))).toBe(true)

    engine.detach()
  })

  it('每根 bar 的气泡数被 bubblesPerBar 钳住（灌 20 笔大单只画 3 个圆）', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    const last = bars[bars.length - 1]
    engine.pushPrints(
      Array.from({ length: 20 }, (_, i) => ({
        price: last.levels[i % last.levels.length].price,
        size: 400 + i * 10,
        side: (i % 2 === 0 ? 'buy' : 'sell') as 'buy' | 'sell',
      })),
      last.time,
    )
    engine.setLast(last.close)
    pumpFrame()

    expect(calls.filter((c) => c.fn === 'arc').length).toBe(3)
    engine.detach()
  })

  it('低于 bubbleMinSize 的成交不进气泡池；setOptions 调低阈值后同样的成交就画出来了', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    const last = bars[bars.length - 1]

    engine.pushPrints([{ price: last.close, size: 50, side: 'buy' }], last.time)
    engine.setLast(last.close)
    pumpFrame()
    expect(calls.filter((c) => c.fn === 'arc').length).toBe(0)

    engine.setOptions({ bubbleMinSize: 10 })
    engine.pushPrints([{ price: last.close, size: 50, side: 'buy' }], last.time)
    pumpFrame()
    expect(calls.filter((c) => c.fn === 'arc').length).toBe(1)

    engine.detach()
  })

  it('画布过小时提前退出（不产生任何绘制调用之外的画面内容）', () => {
    const { canvas, calls } = makeCanvas(30, 30)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    engine.setBars(makeBars(5), TICK)
    pumpFrame()

    expect(names(calls)).not.toContain('fillText')
    expect(canvas.width).toBe(300) // 未走到后备尺寸重设
    engine.detach()
  })

  it('注入的 TelemetrySink 收到本帧的真实计数（objectCount/lastDrawMs 非编造）', () => {
    const { canvas } = makeCanvas()
    const seen: { label: string; objectCount: number }[] = []
    const engine = new OrderflowChartEngine(
      { telemetryLabel: 'orderflowchart' },
      {
        report: (_id, panelType, stats) => seen.push({ label: panelType, objectCount: stats.objectCount }),
        clear: () => {},
      },
    )
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(8)
    engine.setBars(bars, TICK)
    engine.pushPrints([{ price: bars[7].close, size: 800, side: 'buy' }], bars[7].time)
    engine.setLast(bars[7].close)
    pumpFrame()

    expect(seen.length).toBe(1)
    expect(seen[0].label).toBe('orderflowchart')
    expect(seen[0].objectCount).toBe(8 + 1) // bars.length + 保留的大单数
    engine.detach()
  })
})
