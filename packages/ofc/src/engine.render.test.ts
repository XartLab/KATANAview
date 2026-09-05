// engine.render.test.ts —— 引擎渲染路径的无头回归。
//
// 为什么需要它：引擎是 rAF 驱动的，浏览器标签页不可见（visibilityState=hidden）时 rAF 根本不触发，
// 于是"打开页面看一眼"无法证明 draw() 还活着——引擎从应用里抽成独立包（@katana/ofc）之后尤其危险，
// 因为编译通过 + 面板挂载成功都不代表画布上真的落下了像素。
//
// 这里用一个记录型 Canvas2D 上下文替身把 draw() 的调用流水录下来，手动泵 rAF，
// 断言七个图层各自留下了痕迹（热力矩形 / 足迹格 / K线描边 / 气泡圆 / VWAP·现价线 / 轴文字 / 空态文案），
// 以及气泡上限这条既有验收铁律。不做像素快照——断言的是"画了什么"，不是"长什么样"。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from './engine'
import type { FootprintBar, OrderBook } from './types'

/* ---------- Canvas2D 替身 ---------- */

type Call = { fn: string; args: unknown[]; fillStyle?: string; globalAlpha?: number; font?: string }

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
    globalAlpha: 1,
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    // 热力 2D 回退：光栅重建发生在离屏 ctx（offscreen recorder），主 ctx 只收到 drawImage 合成。
    drawImage: rec('drawImage'),
    // fillRect 额外带出调用时刻的 fillStyle/globalAlpha：热力 2D 回退靠 globalAlpha≠1 与
    // 足迹/轴/背景（恒 1）区分，色系断言靠 fillStyle。
    fillRect: (...args: unknown[]) =>
      calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle, globalAlpha: ctx.globalAlpha }),
    strokeRect: rec('strokeRect'),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, font: ctx.font }),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
    // Large Trades 3D 风格（CERE-346）：主体渐变 + 高光各一次；Flat 绝不调用
    createRadialGradient: (...args: unknown[]) => {
      calls.push({ fn: 'createRadialGradient', args })
      return { addColorStop: () => {} }
    },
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
    style: { touchAction: '' },
    pointerCaptureCount: 0,
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {
      canvas.pointerCaptureCount += 1
    },
  }
  return { canvas, ctx, calls, listeners }
}

/** 向画布上已注册的事件监听器派发一个合成的 pointer 事件（无 DOM，直接调存储的 listener） */
function dispatch(listeners: Map<string, EventListener>, type: string, ev: Partial<PointerEvent>) {
  const fn = listeners.get(type)
  expect(fn).toBeDefined()
  fn!(ev as Event)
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

/** 热力层 2D 回退的 fillRect：热力单元格走 ctx.globalAlpha 调透明度，足迹/轴/背景恒为 1 */
function heatFills(calls: Call[]): Call[] {
  return calls.filter((c) => c.fn === 'fillRect' && typeof c.globalAlpha === 'number' && c.globalAlpha !== 1)
}

/* ---------- 热力 2D 回退的离屏光栅替身（vitest environment=node，无 document） ---------- */

let offscreenCanvases: { calls: Call[] }[] = []

/**
 * 为引擎注入离屏光栅画布替身：document.createElement('canvas') 返回一个
 * recorder-backed canvas，热力光栅重建的 fillRect 就落在 offscreenCanvases 里；
 * 主 ctx 只记录 drawImage 合成。返回后由 afterEach 的 vi.unstubAllGlobals() 还原。
 */
function stubOffscreenRaster(): { calls: Call[] }[] {
  offscreenCanvases = []
  const patchedCreateElement = (tag: string) => {
    if (tag === 'canvas') {
      const { ctx, calls } = makeRecorder()
      const canvas = {
        width: 300,
        height: 150,
        getContext: () => ctx,
        setAttribute: () => {},
        style: {},
      }
      offscreenCanvases.push({ calls })
      return canvas
    }
    return null
  }
  vi.stubGlobal('document', { createElement: patchedCreateElement })
  return offscreenCanvases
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
    // bar 宽 80 → LOD labels 档，足迹 chip 才落笔（默认 22px 只画蜡烛）
    const engine = new OrderflowChartEngine({ barWidthDefault: 80 })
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

  it('Large Trades（CERE-346）：默认 flat 不建渐变且自动窗口只留前 20%；setOptions 切 3d 每颗两次 createRadialGradient；square 不画圆且写 USD 标签', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    const last = bars[bars.length - 1]
    engine.pushPrints(
      [
        { price: last.close, size: 900, side: 'buy' },
        { price: last.low, size: 700, side: 'sell' },
      ],
      last.time,
    )
    engine.setLast(last.close)
    pumpFrame()
    expect(names(calls)).not.toContain('createRadialGradient')
    expect(calls.filter((c) => c.fn === 'arc').length).toBe(1) // 自动窗口 = 可见成交 80 分位以上 → 只剩 900 那笔

    calls.length = 0
    engine.setOptions({ bubbleStyle: '3d', bubbleMinNotional: 1 }) // 下限 1 USD → 两笔都进窗口
    pumpFrame()
    expect(calls.filter((c) => c.fn === 'createRadialGradient').length).toBe(4)

    calls.length = 0
    engine.setOptions({ bubbleStyle: 'flat', bubbleShape: 'square' })
    pumpFrame()
    expect(names(calls)).not.toContain('arc')
    expect(names(calls)).toContain('closePath')
    // 22px 的最大气泡写 fmtNotional（900 × ~100.1 → "90.1K"）
    expect(texts(calls).some((t) => /^\d+\.\dK$/.test(t))).toBe(true)

    calls.length = 0
    engine.setOptions({ bubbleShowLabels: false })
    pumpFrame()
    expect(texts(calls).some((t) => /^\d+\.\dK$/.test(t))).toBe(false)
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

  /* ---------- Phase 1.4 热力层（node 无 navigator.gpu，天然走 Canvas2D 回退冒烟） ---------- */

  it('热力层：无挂单簿数据不落笔；pushBookSample 走 2D 回退光栅且 rg 色系 bid=up/ask=down', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const offscreens = stubOffscreenRaster()
    const engine = new OrderflowChartEngine({ heatmapColorScheme: 'rg' })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(12)
    engine.setBars(bars, TICK)
    engine.setLast(bars[11].close)
    pumpFrame()
    expect(heatFills(calls)).toHaveLength(0) // 无挂单簿 → 热力层静默
    expect(names(calls)).not.toContain('drawImage') // 也无光栅可合成

    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
    pumpFrame()
    // 主 ctx 只合成缓存光栅，不逐格画热力
    expect(names(calls)).toContain('drawImage')
    const heat = heatFills(offscreens.flatMap((o) => o.calls))
    expect(heat.length).toBeGreaterThan(0)
    const fills = new Set(heat.map((c) => c.fillStyle))
    // rg 色系：bid 列主升色、ask 列主跌色（引擎缺省 up=#26a69a / down=#ef5350）
    expect(fills.has('#26a69a')).toBe(true)
    expect(fills.has('#ef5350')).toBe(true)
    engine.detach()
  })

  it('热力层色系：mono 单色密度、by 蓝/橙，与 rg 的 up/down 互斥', () => {
    const { canvas } = makeCanvas(900, 500)
    const bars = makeBars(8)
    for (const scheme of ['mono', 'by'] as const) {
      const offscreens = stubOffscreenRaster()
      const engine = new OrderflowChartEngine({ heatmapColorScheme: scheme })
      engine.attach(canvas as unknown as HTMLCanvasElement)
      engine.setBars(bars, TICK)
      for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
      engine.setLast(bars[7].close)
      pumpFrame()
      const fills = new Set(heatFills(offscreens.flatMap((o) => o.calls)).map((c) => c.fillStyle))
      if (scheme === 'mono') {
        expect(fills.size).toBe(1)
        expect([...fills][0]).toBe('#4fc3f7')
      } else {
        // by：蓝(bid)/橙(ask) 两色都出现，且不是 rg 的 up/down 缺省色
        expect(fills.has('#22d3ee')).toBe(true)
        expect(fills.has('#fb923c')).toBe(true)
        expect(fills.has('#26a69a')).toBe(false)
        expect(fills.has('#ef5350')).toBe(false)
      }
      engine.detach()
    }
  })

  it('热力层 intensity 模式：adaptive 与 max 都走通，样式切换强制光栅重建', () => {
    const { canvas } = makeCanvas(900, 500)
    const offscreens = stubOffscreenRaster()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(8)
    engine.setBars(bars, TICK)
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
    engine.setLast(bars[7].close)

    for (const mode of ['adaptive', 'max'] as const) {
      const before = heatFills(offscreens.flatMap((o) => o.calls)).length
      engine.setOptions({ heatmapIntensityMode: mode })
      pumpFrame()
      const after = heatFills(offscreens.flatMap((o) => o.calls)).length
      expect(after).toBeGreaterThan(before) // 样式键变更 → 重建出新的热力矩形
    }
    engine.detach()
  })

  it('pushDepth 网格/深度模式：连续更新同一深度列、size=0 撤单移除该档', () => {
    const { canvas } = makeCanvas(900, 500)
    const offscreens = stubOffscreenRaster()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(makeBars(8), TICK)
    engine.setLast(100.04)

    engine.pushDepth([[100.02, 500, false], [100.06, 600, true]])
    pumpFrame()
    const mark = heatFills(offscreens.flatMap((o) => o.calls)).length
    expect(mark).toBeGreaterThan(0)

    engine.pushDepth([[100.06, 0, true]]) // 撤掉 100.06 的 ask 档
    pumpFrame()
    // 光栅重建追加重画当前深度列（offscreen 调用是累计的）：测最后一次重建的增量
    const after = heatFills(offscreens.flatMap((o) => o.calls)).length - mark
    expect(after).toBeGreaterThan(0)
    expect(after).toBeLessThan(mark) // 撤档后只剩 1 档 < 先前 2 档
    engine.detach()
  })

  it('setHeatmap 批量网格：右对齐横跨绘图区渲染（2D 回退）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const offscreens = stubOffscreenRaster()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(makeBars(8), TICK)
    const rows = 30
    const cols = 20
    const data = new Array<number>(rows * cols * 2).fill(0)
    // 可见价格范围 ~[100, 100.19]：把量铺在中段行（price ~100.10–100.17）
    for (let c = 3; c < 15; c++) {
      for (let r = 15; r < 25; r++) {
        data[(c * rows + r) * 2] = 50
        data[(c * rows + r) * 2 + 1] = 40
      }
    }
    engine.setHeatmap(data, rows, cols, 100, 100.2, T0, T0 + 8 * 60)
    engine.setLast(100.1)
    pumpFrame()
    expect(heatFills(offscreens.flatMap((o) => o.calls)).length).toBeGreaterThan(0)
    expect(names(calls)).toContain('drawImage')
    engine.detach()
  })

  it('pushWalls 画挂单墙（accent 横线 + 「墙 N」标签），受 wallsMax 截断且不依赖热力数据', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine({ wallsMax: 2 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6)
    engine.setBars(bars, TICK) // 不喂 book sample——墙独立渲染
    engine.pushWalls([
      [bars[5].time, bars[5].close, 500],
      [bars[4].time, bars[4].close, 900],
      [bars[3].time, bars[3].close, 700],
    ])
    engine.setLast(bars[5].close)
    pumpFrame()

    const labels = texts(calls).filter((t) => t.startsWith('墙'))
    expect(labels).toHaveLength(2) // wallsMax=2 → 只画前 2 个（500、900）
    expect(labels.some((t) => t.includes('500'))).toBe(true)
    expect(labels.some((t) => t.includes('900'))).toBe(true)
    expect(labels.some((t) => t.includes('700'))).toBe(false)
    engine.detach()
  })

  /* ---------- Phase 1.5 触控/pointer 交互（无 DOM，直接向注册的 listener 派发合成事件） ---------- */

  it('单指/鼠标拖拽平移：pointerdown→pointermove 换算 offset，并钳位到至少 4 根 bar 可见', () => {
    const { canvas, listeners } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(makeBars(20), TICK) // 20 bar → max offset 16
    const ev = (clientX: number) => ({ pointerId: 1, pointerType: 'mouse', clientX, clientY: 250 })

    dispatch(listeners, 'pointerdown', { ...ev(500), preventDefault: () => {} })
    dispatch(listeners, 'pointermove', ev(544)) // barW=22 → +2 bars
    expect(engine.viewOffset).toBe(2)

    dispatch(listeners, 'pointermove', ev(500 + 44 * 100)) // 拖过头 → 钳到 16
    expect(engine.viewOffset).toBe(16)

    dispatch(listeners, 'pointermove', ev(500 - 44 * 100)) // 左拖回负 → 钳到 0
    expect(engine.viewOffset).toBe(0)
    engine.detach()
  })

  it('双指捏合：两指距离放大 → barWidth 放大，捏合回原距 → 恢复', () => {
    const { canvas, listeners } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(makeBars(8), TICK)
    expect(engine.barWidth).toBe(22)
    const ev = (id: number, clientX: number) => ({ pointerId: id, pointerType: 'touch', clientX, clientY: 200 })

    dispatch(listeners, 'pointerdown', { ...ev(1, 300), preventDefault: () => {} })
    dispatch(listeners, 'pointerdown', { ...ev(2, 400), preventDefault: () => {} }) // 起始距离 100
    dispatch(listeners, 'pointermove', ev(1, 250))
    dispatch(listeners, 'pointermove', ev(2, 450)) // 距离 200 → factor 2 → 22*2=44
    expect(engine.barWidth).toBe(44)

    dispatch(listeners, 'pointermove', ev(1, 300))
    dispatch(listeners, 'pointermove', ev(2, 400)) // 回到距离 100 → factor 1 → 恢复 22
    expect(engine.barWidth).toBe(22)
    engine.detach()
  })

  it('pointercancel 清理会话：取消后同 pointerId 不再拖拽', () => {
    const { canvas, listeners } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(makeBars(20), TICK)

    dispatch(listeners, 'pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 500, clientY: 200, preventDefault: () => {} })
    dispatch(listeners, 'pointercancel', { pointerId: 1, pointerType: 'touch' })
    dispatch(listeners, 'pointermove', { pointerId: 1, pointerType: 'touch', clientX: 900, clientY: 200 })
    expect(engine.viewOffset).toBe(0)
    engine.detach()
  })

  it('attach 设置 canvas touch-action:none；pointerdown 触发 setPointerCapture', () => {
    const { canvas, listeners } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)
    expect((canvas.style as { touchAction: string }).touchAction).toBe('none')

    dispatch(listeners, 'pointerdown', { pointerId: 7, pointerType: 'touch', clientX: 100, clientY: 100, preventDefault: () => {} })
    expect((canvas as { pointerCaptureCount: number }).pointerCaptureCount).toBe(1)
    engine.detach()
  })
})
