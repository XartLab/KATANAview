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

type Call = { fn: string; args: unknown[]; fillStyle?: string }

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
    // fillRect 额外把当时的 fillStyle 快照进调用记录——热力/气泡的颜色断言（衰减、分位数
    // 归一化）需要"这一格画的是什么颜色"，而 fillStyle 本身只是普通属性赋值，不经过 rec()。
    fillRect: (...args: unknown[]) => {
      calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle })
    },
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

/** 独立复算 draw() 内部的 y 轴定标几何（lo/hi/plotH/cellH/xAt）——不是从引擎读出来的，
 *  是照着 engine.ts draw() 里那段公式在测试里重新算一遍，用来断言"某个热力格落在哪个 y"。
 *  这段公式本身不是本次改动范围（spec 明确说 lo/hi 不受热力改动影响），故照抄不算重复实现。 */
const DEFAULT_AXIS_W = 64
const DEFAULT_AXIS_H = 20

function computeGeom(bars: FootprintBar[], last: number, tick: number, clientW = 900, clientH = 500, barW = 22) {
  const plotW = clientW - DEFAULT_AXIS_W
  const plotH = clientH - DEFAULT_AXIS_H
  let lo = Infinity
  let hi = -Infinity
  for (const b of bars) {
    if (b.low < lo) lo = b.low
    if (b.high > hi) hi = b.high
  }
  if (last > 0) {
    lo = Math.min(lo, last)
    hi = Math.max(hi, last)
  }
  const pad = (hi - lo) * 0.04 || tick * 4
  lo -= pad
  hi += pad
  const y = (price: number) => plotH - ((price - lo) / (hi - lo)) * plotH
  const cellH = Math.max(1, Math.abs(y(lo) - y(lo + tick)))
  const xAt = (i: number, visLen: number) => plotW - (visLen - i) * barW
  return { lo, hi, plotW, plotH, y, cellH, xAt }
}

/** rgba(...) 字符串里的 alpha 分量——用来断言衰减/分位数归一化产出的 fillStyle 是否符合预期 */
function rgbaAlpha(style: string | undefined): number {
  if (!style) throw new Error('fillStyle not captured on this fillRect call')
  const m = style.match(/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([\d.]+)\)/)
  if (!m) throw new Error(`not an rgba() string: ${style}`)
  return Number(m[1])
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

/* ---------- issue #ofc-visual-parity：热力持久场 + 大单气泡对数半径 ---------- */

describe('热力持久场——不再钳制到各 bar 自己的高低范围', () => {
  it('热力格出现在远超所在 bar 高低范围的价位（旧的 ±1.5 tick 钳制已去除）', () => {
    const { canvas, calls } = makeCanvas()
    // 显式桶宽 10s，避免依赖 60s bar 的自动 1/8 派生细节——本用例只关心"钳制去除了没有"
    const engine = new OrderflowChartEngine({ heatColumnIntervalMs: 10_000 })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    const bar3 = bars[3] // low=100.06 high=100.10（makeBars: base=100+i*0.02, 档距 4*TICK）
    const atMs = bar3.time * 1000 + 5_000 // 落在 bar3 的时间窗内
    // 自定义挂单簿：两档价位都明显落在 bar3 自身高低范围之外，但仍在全窗口 lo/hi 之内
    const wideBook: OrderBook = { bids: [[100.02, 400]], asks: [[100.13, 500]] }
    engine.pushBookSample(wideBook, bar3.time, atMs)
    engine.setLast(bars[5].close)
    pumpFrame()

    const geom = computeGeom(bars, bars[5].close, TICK)
    const barIntervalMs = 60_000 // makeBars 相邻 bar 间隔 60s，median 派生同值
    const colW = 22 * (10_000 / barIntervalMs)
    const yAsk = geom.y(100.13) - geom.cellH / 2
    const yBid = geom.y(100.02) - geom.cellH / 2

    const heatRects = calls.filter(
      (c) => c.fn === 'fillRect' && Math.abs((c.args[2] as number) - colW) < 1e-6,
    )
    expect(heatRects.some((c) => Math.abs((c.args[1] as number) - yAsk) < 1e-6)).toBe(true)
    expect(heatRects.some((c) => Math.abs((c.args[1] as number) - yBid) < 1e-6)).toBe(true)

    // 两个价位都确实落在 bar3 自身高低范围之外（不是巧合落在范围内）
    const barTopY = geom.y(bar3.high)
    const barBotY = geom.y(bar3.low)
    expect(geom.y(100.13)).toBeLessThan(barTopY) // 高于 bar3.high → 屏幕 y 更小（更靠上）
    expect(geom.y(100.02)).toBeGreaterThan(barBotY) // 低于 bar3.low → 屏幕 y 更大（更靠下）

    engine.detach()
  })
})

describe('热力 ring buffer：时间桶折叠 + 封顶', () => {
  it('两次挂单簿采样落进同一个 10s 桶 → 折成 1 列 samples=2；跨桶则各自成列', () => {
    const { canvas } = makeCanvas()
    const engine = new OrderflowChartEngine({ heatColumnIntervalMs: 10_000 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(makeBars(6), TICK)

    const bucketMs = 10_000
    const bucketStart = Math.floor((T0 + 120) * 1000 / bucketMs) * bucketMs // 对齐 bar[2] 附近
    const book = makeBook(100)

    engine.pushBookSample(book, T0 + 120, bucketStart + 1_000)
    let dbg = engine.getHeatRingDebug()
    expect(dbg.size).toBe(1)
    expect(dbg.newestSamples).toBe(1)

    engine.pushBookSample(book, T0 + 120, bucketStart + 8_000) // 同一个 10s 桶内
    dbg = engine.getHeatRingDebug()
    expect(dbg.size).toBe(1)
    expect(dbg.newestSamples).toBe(2)

    engine.pushBookSample(book, T0 + 120, bucketStart + bucketMs + 500) // 跨到下一个桶
    dbg = engine.getHeatRingDebug()
    expect(dbg.size).toBe(2)
    expect(dbg.newestSamples).toBe(1)

    engine.detach()
  })

  it('灌远超 maxHeatmapColumns 的采样量后，列数任意时刻都不超过容量上限', () => {
    const { canvas } = makeCanvas()
    const cap = 50
    const engine = new OrderflowChartEngine({ heatColumnIntervalMs: 1_000, maxHeatmapColumns: cap })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(makeBars(6), TICK)

    const base = T0 * 1000
    const book = makeBook(100)
    for (let i = 0; i < 500; i++) {
      engine.pushBookSample(book, T0, base + i * 1_000)
      expect(engine.getHeatRingDebug().size).toBeLessThanOrEqual(cap)
    }
    expect(engine.getHeatRingDebug().size).toBe(cap)

    engine.detach()
  })
})

describe('热力年龄衰减 + 分位数归一化', () => {
  it('年龄衰减：同样的挂单值，最老的可见列渲染 alpha 严格低于最新列', () => {
    const { canvas, calls } = makeCanvas()
    // decay=0.5 故意取极端值，让新旧两列的 alpha 差异不依赖精确浮点比较
    const engine = new OrderflowChartEngine({
      heatColumnIntervalMs: 10_000,
      heatmapColumnDecay: 0.5,
      maxHeatmapColumns: 50,
    })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6)
    engine.setBars(bars, TICK)

    const bar2Start = bars[2].time * 1000
    const book: OrderBook = { bids: [[100, 500]], asks: [] } // 单一价位，5 列的 colMax 逐样本均值相同
    const N = 5
    for (let i = 0; i < N; i++) {
      engine.pushBookSample(book, bars[2].time, bar2Start + 1_000 + i * 10_000)
    }
    engine.setLast(bars[5].close)
    pumpFrame()

    const geom = computeGeom(bars, bars[5].close, TICK)
    const colW = 22 * (10_000 / 60_000)
    const yAt100 = geom.y(100) - geom.cellH / 2
    const heatCells = calls.filter(
      (c) => c.fn === 'fillRect' && Math.abs((c.args[2] as number) - colW) < 1e-6 && Math.abs((c.args[1] as number) - yAt100) < 1e-6,
    )
    expect(heatCells.length).toBe(N) // forEach 旧→新，calls 顺序即时间顺序
    const oldestAlpha = rgbaAlpha(heatCells[0].fillStyle)
    const newestAlpha = rgbaAlpha(heatCells[N - 1].fillStyle)
    expect(newestAlpha).toBeGreaterThan(oldestAlpha)

    engine.detach()
  })

  it('分位数归一化不被单点巨墙污染：巨墙之后的普通列仍然可见（旧 heatMax 会把它们压到不可见）', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine({
      heatColumnIntervalMs: 1_000,
      maxHeatmapColumns: 250,
      heatmapIntensityPercentile: 0.99,
    })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6)
    engine.setBars(bars, TICK)

    const bar0Start = bars[0].time * 1000
    // 巨墙：一次性挂单量比后面所有普通列大 4 个数量级
    engine.pushBookSample({ bids: [[100, 200_000]], asks: [] }, bars[0].time, bar0Start + 500)
    const ORDINARY_N = 200
    for (let i = 0; i < ORDINARY_N; i++) {
      engine.pushBookSample({ bids: [[100, 40]], asks: [] }, bars[0].time, bar0Start + 1_000 + i * 1_000)
    }
    engine.setLast(bars[5].close)
    pumpFrame()

    const geom = computeGeom(bars, bars[5].close, TICK)
    // 引擎侧对列宽有 Math.max(1, ...) 下限钳位（bucketMs=1000 相对 barIntervalMs=60000 的
    // 名义列宽 0.367px 太窄，钳到 1px）——期望值必须照抄这条钳位，否则永远匹配不到
    const colW = Math.max(1, 22 * (1_000 / 60_000))
    const yAt100 = geom.y(100) - geom.cellH / 2
    const heatCells = calls.filter(
      (c) => c.fn === 'fillRect' && Math.abs((c.args[2] as number) - colW) < 1e-6 && Math.abs((c.args[1] as number) - yAt100) < 1e-6,
    )
    // 巨墙 + 全部普通列都画出来了（旧的全窗口绝对 max 会把普通列的强度压到 <0.03 的旧地板之下、
    // 直接被跳过——新的分位数基准下它们仍然可见）
    expect(heatCells.length).toBe(1 + ORDINARY_N)
    for (const c of heatCells) expect(rgbaAlpha(c.fillStyle)).toBeGreaterThan(0)
    // 挑最新的普通列，明确验证它不是贴着 0 的边缘值
    expect(rgbaAlpha(heatCells[heatCells.length - 1].fillStyle)).toBeGreaterThan(0.05)

    engine.detach()
  })
})

describe('大单气泡：对数半径 + 数量级标签', () => {
  it('半径按 log(size/bubbleMinSize) 映射到 [bubbleRadiusMin, bubbleRadiusMax] 全区间', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    // 两笔放在不同 bar，避免被 bubblesPerBar=3 的同 bar 竞争影响
    engine.pushPrints([{ price: bars[0].close, size: 300, side: 'buy' }], bars[0].time) // = bubbleMinSize → r≈4
    engine.pushPrints([{ price: bars[5].close, size: 3_000_000, side: 'sell' }], bars[5].time) // 可见最大 → r≈44
    engine.setLast(bars[5].close)
    pumpFrame()

    const radii = calls.filter((c) => c.fn === 'arc').map((c) => c.args[2] as number)
    expect(Math.min(...radii)).toBeCloseTo(4, 1)
    expect(Math.max(...radii)).toBeCloseTo(44, 1)

    engine.detach()
  })

  it('气泡半径 ≥ bubbleLabelMinRadius 才画数量级标签；小气泡不画', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    engine.pushPrints([{ price: bars[0].close, size: 300, side: 'buy' }], bars[0].time) // r≈4 < 14，不画标签
    engine.pushPrints([{ price: bars[5].close, size: 3_000_000, side: 'sell' }], bars[5].time) // r≈44 ≥ 14，画标签
    engine.setLast(bars[5].close)
    pumpFrame()

    const allTexts = texts(calls)
    expect(allTexts).toContain('3.0M') // fmtMagnitude(3_000_000)
    expect(allTexts).not.toContain('300') // 小气泡的数量级文本没有被画出来

    engine.detach()
  })
})
