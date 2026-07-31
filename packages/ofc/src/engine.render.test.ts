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
import { fmtMagnitude } from './paint'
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
    // fillText 同样快照当时的 fillStyle——delta 标签的颜色断言（按正负号取 up/down 主题色）需要它，
    // 既有用例只按文本内容断言、不看颜色，加这个字段不影响它们。
    fillText: (...args: unknown[]) => {
      calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle })
    },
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
// issue #ofc-visual-parity F2 round 2：barWidthDefault 22→56（22px 放不下两个 bid|ask 数字，
// 逼得 round 1 去砍文字门槛反而挤成一坨噪声；见 OFC_DEFAULT_OPTIONS/interactionTokens.ts 注释）
const DEFAULT_BAR_W = 56

function computeGeom(bars: FootprintBar[], last: number, tick: number, clientW = 900, clientH = 500, barW = DEFAULT_BAR_W) {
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

/** 复算 paint.ts#heatColor 落到 fillStyle 上的 alpha——连续值到字符串之间有两道损失，断言必须
 *  两道都复刻，否则会因为对不上而假红：
 *    1. 32 档量化（ALPHA_STEPS，步长 1/31≈0.032）
 *    2. `a.toFixed(3)`（paint.ts:81）——rgba 字符串只保留 3 位小数，测试再 Number() 解析回来，
 *       拿到的必然是舍入过的值（例：9/31=0.2903225… 落到字符串是 "0.290" → 0.29）
 *  只做第 1 步会剩下 ~3e-4 的残差，在 toBeCloseTo(…, 5) 下必挂。 */
function quantizeAlphaLikePaint(alpha: number): number {
  const ALPHA_STEPS = 32
  const clamped = Math.min(1, Math.max(0, alpha))
  const stepped = Math.round(clamped * (ALPHA_STEPS - 1)) / (ALPHA_STEPS - 1)
  return Number(stepped.toFixed(3))
}

/** value/scale → 期望的（量化后）热力 alpha，照抄 IntensityScaler.normalize + intensityToAlpha +
 *  heatColor 三段公式；供热力聚合回归用例手算期望值，不依赖引擎内部状态。 */
function expectedHeatAlpha(value: number, scale: number, alphaMin = 0.08, alphaMax = 0.78): number {
  if (scale <= 0 || value <= 0) return 0
  const intensity = Math.pow(Math.min(1, value / scale), 0.5)
  const raw = alphaMin + Math.min(1, intensity) * (alphaMax - alphaMin)
  return quantizeAlphaLikePaint(raw)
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
    const colW = DEFAULT_BAR_W * (10_000 / barIntervalMs)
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
    const colW = DEFAULT_BAR_W * (10_000 / 60_000)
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
    const colW = Math.max(1, DEFAULT_BAR_W * (1_000 / 60_000))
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
  // F1 修复后有效上限被 bar 宽度封顶：barWidthDefault=56（F2 round 2 上调）, bubbleRadiusBarWidthFactor=1.1
  // → barW*factor = 61.6 > bubbleRadiusMax(44)，此处包默认的绝对像素上限 44 才是真正生效的那个——
  // 与 barW=22 时代（barW*factor=24.2 < 44）恰好相反，effMaxRadius 用 Math.min 两者都要算。
  const EFF_MAX_AT_DEFAULT_BARW = Math.min(44, DEFAULT_BAR_W * 1.1)

  it('半径按 log(size/bubbleMinSize) 映射到 [bubbleRadiusMin, effMaxRadius] 全区间（effMaxRadius 由 bar 宽度封顶，非绝对 44px）', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    // 两笔放在不同 bar，避免被 bubblesPerBar=3 的同 bar 竞争影响
    engine.pushPrints([{ price: bars[0].close, size: 300, side: 'buy' }], bars[0].time) // = bubbleMinSize → r≈4
    engine.pushPrints([{ price: bars[5].close, size: 3_000_000, side: 'sell' }], bars[5].time) // 可见最大 → r≈effMaxRadius
    engine.setLast(bars[5].close)
    pumpFrame()

    const radii = calls.filter((c) => c.fn === 'arc').map((c) => c.args[2] as number)
    expect(Math.min(...radii)).toBeCloseTo(4, 1)
    expect(Math.max(...radii)).toBeCloseTo(EFF_MAX_AT_DEFAULT_BARW, 1)

    engine.detach()
  })

  it('F1：有效半径上限永远不超过 barW * bubbleRadiusBarWidthFactor，即便请求的 bubbleRadiusMax 更大', () => {
    const { canvas, calls } = makeCanvas()
    // bubbleRadiusMax 故意给一个远大于 barW*factor 的值——验证真正生效的是较小的那个
    const engine = new OrderflowChartEngine({ bubbleRadiusMax: 200, bubbleRadiusBarWidthFactor: 1.1 })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    engine.pushPrints([{ price: bars[5].close, size: 3_000_000, side: 'sell' }], bars[5].time)
    engine.setLast(bars[5].close)
    pumpFrame()

    const radii = calls.filter((c) => c.fn === 'arc').map((c) => c.args[2] as number)
    for (const r of radii) expect(r).toBeLessThanOrEqual(DEFAULT_BAR_W * 1.1 + 1e-9)

    engine.detach()
  })

  it('气泡半径 ≥ bubbleLabelMinRadius 才画数量级标签；小气泡不画', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(6)
    engine.setBars(bars, TICK)
    engine.pushPrints([{ price: bars[0].close, size: 300, side: 'buy' }], bars[0].time) // r≈4 < 14，不画标签
    engine.pushPrints([{ price: bars[5].close, size: 3_000_000, side: 'sell' }], bars[5].time) // r≈effMaxRadius(44) ≥ 14，画标签
    engine.setLast(bars[5].close)
    pumpFrame()

    const allTexts = texts(calls)
    expect(allTexts).toContain('3.0M') // fmtMagnitude(3_000_000)
    expect(allTexts).not.toContain('300') // 小气泡的数量级文本没有被画出来

    engine.detach()
  })
})

describe('足迹格：measureText 实测显示门槛 + 缩写格式化（issue #ofc-visual-parity F2 round 2）', () => {
  it('默认 bar 宽（56px）下数字会画出来——旧的 22px 默认值连一个数字的位置都不够', () => {
    const bars = makeBars(12)
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine() // 不覆盖 barWidthDefault，就是要测包默认值本身
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setBars(bars, TICK)
    engine.setLast(bars[11].close)
    pumpFrame()

    // 直接断言最后一根 bar 的具体 bidVolume/askVolume（fmtMagnitude 格式）都画出来了，
    // 不用宽松的数字正则（避免误配价格轴"100.06"这类同样是数字的刻度文本）。
    const lastBar = bars[11]
    const allTexts = texts(calls)
    for (const lv of lastBar.levels) {
      expect(allTexts).toContain(fmtMagnitude(lv.bidVolume))
      expect(allTexts).toContain(fmtMagnitude(lv.askVolume))
    }

    engine.detach()
  })

  it('足迹数字用 fmtMagnitude 缩写（大成交量画成 803K/3.5M 这类，不是原始整数）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine() // 默认 barWidthDefault=56 足够放下 "803K"/"3.5M"
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(3).map((b) => ({
      ...b,
      levels: b.levels.map((lv) => ({ ...lv, bidVolume: 803_000, askVolume: 3_500_000 })),
    }))
    engine.setBars(bars, TICK)
    engine.setLast(bars[2].close)
    pumpFrame()

    const allTexts = texts(calls)
    expect(allTexts).toContain('803K')
    expect(allTexts).toContain('3.5M')
    expect(allTexts).not.toContain('803000')
    expect(allTexts).not.toContain('3500000')

    engine.detach()
  })

  it('数字实测放不下半个 bar 宽时不画（不是靠固定像素门槛猜，是真的 measureText 量出来放不下）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    // barW=30 顶住了 footprintTextMinBarWidth(26) 这道廉价前置筛（30>=26,测的就是它之后
    // 真正生效的 measureText 判据），但两个格式化后的大数字实测宽度放不进 barW/2-2=13px
    const engine = new OrderflowChartEngine({ barWidthDefault: 30 })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(3).map((b) => ({
      ...b,
      levels: b.levels.map((lv) => ({ ...lv, bidVolume: 803_000, askVolume: 3_500_000 })),
    }))
    engine.setBars(bars, TICK)
    engine.setLast(bars[2].close)
    pumpFrame()

    const allTexts = texts(calls)
    expect(allTexts).not.toContain('803K')
    expect(allTexts).not.toContain('3.5M')
    // 足迹格本身（颜色层）仍然照画——只是数字被 measureText 判定放不下才跳过，不是整层没画
    const footprintFillRectCount = calls.filter((c) => c.fn === 'fillRect').length
    expect(footprintFillRectCount).toBeGreaterThan(0)

    engine.detach()
  })
})

describe('足迹格颜色：恒定背景 alpha + 份额驱动的峰值（issue #ofc-visual-parity F2 round 2：分母改成全可见窗口最大值）', () => {
  it('低份额档位 alpha 接近 footprintBackingAlpha；POC 档位（份额=1）alpha 显著更高', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    // 单根 bar，两档：一档量很小（份额≈0.01），POC 档量占满全窗口最大值（份额=1，此用例只有
    // 一根 bar,窗口最大值就等于这根 bar 自己的 pocVolume,数值上和 round 1 的版本一致）。
    // 两档价差刻意钉在 1 个 TICK(0.01)——deriveTick() 会从相邻 level 价差反推 tick，
    // 若两档间距不是 0.01，引擎实际生效的 tick 就会偏离测试常量 TICK，cellH 随之对不上。
    const pocLevel = { price: 100.02, bidVolume: 500, askVolume: 500 }
    const quietLevel = { price: 100.01, bidVolume: 5, askVolume: 5 }
    const bar: FootprintBar = {
      time: T0,
      open: 100.0,
      high: 100.04,
      low: 99.98,
      close: 100.02,
      levels: [quietLevel, pocLevel],
      totalVolume: 1010,
      delta: 0,
      bidVolume: 505,
      askVolume: 505,
      pocPrice: pocLevel.price,
      pocVolume: pocLevel.bidVolume + pocLevel.askVolume, // = 1000
    }
    engine.setBars([bar], TICK)
    engine.setLast(bar.close)
    pumpFrame()

    const geom = computeGeom([bar], bar.close, TICK)
    const yQuiet = geom.y(quietLevel.price) - geom.cellH / 2
    const yPoc = geom.y(pocLevel.price) - geom.cellH / 2

    const footprintFillRects = calls.filter((c) => c.fn === 'fillRect' && Math.abs((c.args[3] as number) - Math.max(geom.cellH - 1, 1)) < 1e-6)
    const quietRect = footprintFillRects.find((c) => Math.abs((c.args[1] as number) - yQuiet) < 1e-6)
    const pocRect = footprintFillRects.find((c) => Math.abs((c.args[1] as number) - yPoc) < 1e-6)
    expect(quietRect).toBeDefined()
    expect(pocRect).toBeDefined()

    const BACKING = 0.1 // OFC_DEFAULT_OPTIONS.footprintBackingAlpha
    const quietAlpha = rgbaAlpha(quietRect!.fillStyle)
    const pocAlpha = rgbaAlpha(pocRect!.fillStyle)
    // 低份额档位应当紧贴背景 alpha（份额=0.01，share**1.6 的峰值项接近 0）
    expect(quietAlpha).toBeCloseTo(BACKING, 1)
    // POC 档位份额=1，峰值项拉满 → alpha 显著高于安静档位
    expect(pocAlpha).toBeGreaterThan(quietAlpha + 0.3)

    engine.detach()
  })

  it('回归用例：档位是自己 bar 里最大的（=自己的 POC），但相对全窗口最大值很小 → 仍应贴着背景 alpha，' +
    '不是 round 1 那个"分母取 bar 自己 pocVolume"的 bug（那样会把它误判成份额=1 的峰值）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    // barA 只有一档，量很小(=10)，但因为它是 barA 里唯一/最大的档，就是 barA 自己的 POC——
    // round 1 的 share=total/自己的pocVolume 在这里恒等于 1，会把它画成峰值。
    const smallLevel = { price: 100.01, bidVolume: 5, askVolume: 5 } // total=10
    const barA: FootprintBar = {
      time: T0,
      open: 100.0,
      high: 100.02,
      low: 99.99,
      close: 100.01,
      levels: [smallLevel],
      totalVolume: 10,
      delta: 0,
      bidVolume: 5,
      askVolume: 5,
      pocPrice: smallLevel.price,
      pocVolume: 10,
    }
    // barB 有一档巨量(=10000)，同时也是它自己的 POC——它把"全可见窗口最大值"定在 10000，
    // 让 barA 那档相对全窗口来说其实微不足道。
    const hugeLevel = { price: 100.03, bidVolume: 5000, askVolume: 5000 } // total=10000
    const barB: FootprintBar = {
      time: T0 + 60,
      open: 100.0,
      high: 100.04,
      low: 99.99,
      close: 100.03,
      levels: [hugeLevel],
      totalVolume: 10000,
      delta: 0,
      bidVolume: 5000,
      askVolume: 5000,
      pocPrice: hugeLevel.price,
      pocVolume: 10000,
    }
    engine.setBars([barA, barB], TICK)
    engine.setLast(barB.close)
    pumpFrame()

    const geom = computeGeom([barA, barB], barB.close, TICK)
    const ySmall = geom.y(smallLevel.price) - geom.cellH / 2
    const yHuge = geom.y(hugeLevel.price) - geom.cellH / 2

    const footprintFillRects = calls.filter(
      (c) => c.fn === 'fillRect' && Math.abs((c.args[3] as number) - Math.max(geom.cellH - 1, 1)) < 1e-6,
    )
    const smallRect = footprintFillRects.find((c) => Math.abs((c.args[1] as number) - ySmall) < 1e-6)
    const hugeRect = footprintFillRects.find((c) => Math.abs((c.args[1] as number) - yHuge) < 1e-6)
    expect(smallRect).toBeDefined()
    expect(hugeRect).toBeDefined()

    const BACKING = 0.1 // OFC_DEFAULT_OPTIONS.footprintBackingAlpha
    const smallAlpha = rgbaAlpha(smallRect!.fillStyle)
    const hugeAlpha = rgbaAlpha(hugeRect!.fillStyle)
    // 这是本次回归本身：share 分母若还是"自己 bar 的 pocVolume"，smallAlpha 会被算成 ~0.65
    // （backing 0.1 + peak 0.55，因为它是 barA 自己的 POC，份额=1）。换成全窗口最大值分母后，
    // share=10/10000 极小，smallAlpha 应该几乎贴着背景 alpha，而不是峰值。
    expect(smallAlpha).toBeCloseTo(BACKING, 1)
    expect(smallAlpha).toBeLessThan(0.2)
    // hugeLevel 同时是自己 bar 的 POC 和全窗口最大值,两套分母算出来都应该是份额=1 的峰值
    expect(hugeAlpha).toBeGreaterThan(smallAlpha + 0.3)

    engine.detach()
  })
})

/* ---------- issue #ofc-visual-parity Change 1：热力列聚合修正（1a 自动桶宽 / 1b max 聚合 / 1c 实时快照 vs 冻结峰值） ---------- */

describe('热力列聚合：max 聚合 + 实时快照/冻结峰值分工（issue #ofc-visual-parity 1b/1c）', () => {
  it('回归：同一个桶内第二次采样更小时，桶关闭（冻结）后那一列仍保留较大的值（不是被第二次采样冲淡的均值）', () => {
    const { canvas, calls } = makeCanvas()
    // decay=1 + intensityMode='max'：去掉衰减和分位数两个变量，alpha 只由 value/scale 决定，
    // 期望值可以直接照抄 normalize/intensityToAlpha 公式手算，不依赖引擎内部状态。
    const engine = new OrderflowChartEngine({
      heatColumnIntervalMs: 10_000,
      heatmapColumnDecay: 1,
      intensityMode: 'max',
    })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6)
    engine.setBars(bars, TICK)

    // T0 是整千秒，*1000 后 bar2Start 恰好是 10_000 的整数倍——桶边界算起来不会有余数干扰
    const bar2Start = bars[2].time * 1000
    const PA = 100 // 第一个桶：同一价位两次采样，第二次比第一次小
    const PB = 100.05 // 第二个桶：只采一次，触发第一个桶的冻结

    engine.pushBookSample({ bids: [[PA, 100]], asks: [] }, bars[2].time, bar2Start + 1_000) // 桶A 第一次采样：100
    engine.pushBookSample({ bids: [[PA, 30]], asks: [] }, bars[2].time, bar2Start + 8_000) // 桶A 第二次采样：30（更小，同一个 10s 桶内）
    engine.pushBookSample({ bids: [[PB, 999]], asks: [] }, bars[2].time, bar2Start + 10_500) // 桶B：跨桶,触发桶A冻结

    engine.setLast(bars[5].close)
    pumpFrame()

    const geom = computeGeom(bars, bars[5].close, TICK)
    const colW = Math.max(1, DEFAULT_BAR_W * (10_000 / 60_000))
    const yA = geom.y(PA) - geom.cellH / 2
    const yB = geom.y(PB) - geom.cellH / 2

    const rectAt = (yy: number) =>
      calls.find((c) => c.fn === 'fillRect' && Math.abs((c.args[2] as number) - colW) < 1e-6 && Math.abs((c.args[1] as number) - yy) < 1e-6)

    const rectA = rectAt(yA)
    const rectB = rectAt(yB)
    expect(rectA).toBeDefined()
    expect(rectB).toBeDefined()

    // scale（intensityMode='max'）= 两列 colMax 的最大值 = max(100, 999) = 999
    const SCALE = 999

    const alphaA = rgbaAlpha(rectA!.fillStyle)
    const alphaB = rgbaAlpha(rectB!.fillStyle)

    // 桶A 冻结后的值必须是 max(100,30)=100，不是最后一次采样的 30，也不是均值 (100+30)/2=65
    expect(alphaA).toBeCloseTo(expectedHeatAlpha(100, SCALE), 5)
    // 若还是旧的"除以 samples 求均值"bug，这里会算成 value=30(最后一次快照)，alpha 明显更低
    const wrongAlpha = expectedHeatAlpha(30, SCALE)
    expect(alphaA).toBeGreaterThan(wrongAlpha + 0.03)

    // 桶B（最新/实时列）就是它自己唯一一次采样的快照值 999 → 强度钳到 1，alpha=alphaMax（量化后）
    expect(alphaB).toBeCloseTo(expectedHeatAlpha(999, SCALE), 5)

    engine.detach()
  })

  it('实时列 = 最新快照（原地替换,不随桶内采样次数累加）；它后面那一列 = 该桶的运行中峰值', () => {
    const { canvas, calls } = makeCanvas()
    const engine = new OrderflowChartEngine({
      heatColumnIntervalMs: 10_000,
      heatmapColumnDecay: 1,
      intensityMode: 'max',
    })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6)
    engine.setBars(bars, TICK)

    const bar2Start = bars[2].time * 1000
    const P = 100.02 // 同一个价位,同一个桶内三次采样：50 → 200(峰值) → 20(最后一次,最小)

    engine.pushBookSample({ bids: [[P, 50]], asks: [] }, bars[2].time, bar2Start + 1_000)
    engine.pushBookSample({ bids: [[P, 200]], asks: [] }, bars[2].time, bar2Start + 4_000)
    engine.pushBookSample({ bids: [[P, 20]], asks: [] }, bars[2].time, bar2Start + 9_000) // 桶内最后一次快照

    engine.setLast(bars[5].close)
    pumpFrame()

    const geom = computeGeom(bars, bars[5].close, TICK)
    const colW = Math.max(1, DEFAULT_BAR_W * (10_000 / 60_000))
    const yP = geom.y(P) - geom.cellH / 2
    const rectAtP = calls.filter(
      (c) => c.fn === 'fillRect' && Math.abs((c.args[2] as number) - colW) < 1e-6 && Math.abs((c.args[1] as number) - yP) < 1e-6,
    )
    // 桶未关闭（没有第二个桶的采样触发冻结）——ring 里只有这一列,它就是"实时列"，
    // 展示的应该是最后一次快照(20)，不是桶内峰值(200)、也不是三次的均值(90)
    expect(rectAtP.length).toBe(1)

    // 实时列每次采样"整列清空重写"，所以它的 colMax 就等于最后一次快照的值 20（不是桶内
    // 峰值 200——峰值只活在引擎内部的 curMaxCol，不写回实时列）。ring 里只有这一列，
    // scale(intensityMode='max')就是它自己的 colMax=20，自身钳到 1 → alpha=alphaMax（量化后）。
    const alpha = rgbaAlpha(rectAtP[0].fillStyle)
    expect(alpha).toBeCloseTo(expectedHeatAlpha(20, 20), 5)

    engine.detach()
  })

  it('自动桶宽 = 整根 bar 间隔，不是 bar 间隔的 1/8（issue #ofc-visual-parity 1a）', () => {
    const { canvas } = makeCanvas()
    const engine = new OrderflowChartEngine() // 不传 heatColumnIntervalMs：走自动派生
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6) // 相邻 bar 间隔 60s → barIntervalMsCache 派生为 60_000ms
    engine.setBars(bars, TICK)

    // T0 是整千秒，*1000 后是 60_000 的整数倍——base 本身正好落在一个桶的起点上
    const base = T0 * 1000
    const book = makeBook(100)

    // 两次采样相隔 30s（半根 bar），若自动桶宽还是旧的 60_000/8=7_500ms，
    // 30_000ms 跨越了 4 个 7_500ms 桶边界，两次采样会落进不同列；
    // 新行为（桶宽=整根 bar 间隔 60_000ms）下两次采样落在同一个桶内。
    engine.pushBookSample(book, bars[0].time, base + 100)
    engine.pushBookSample(book, bars[0].time, base + 30_000)

    const dbg = engine.getHeatRingDebug()
    expect(dbg.size).toBe(1)
    expect(dbg.newestSamples).toBe(2)

    engine.detach()
  })

  it('显式 heatColumnIntervalMs 覆盖仍然生效（不受自动派生的改动影响）', () => {
    const { canvas } = makeCanvas()
    const engine = new OrderflowChartEngine({ heatColumnIntervalMs: 5_000 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(6)
    engine.setBars(bars, TICK)

    const base = T0 * 1000
    const book = makeBook(100)
    engine.pushBookSample(book, bars[0].time, base + 100)
    engine.pushBookSample(book, bars[0].time, base + 4_999) // 仍在同一个 5s 桶内
    let dbg = engine.getHeatRingDebug()
    expect(dbg.size).toBe(1)
    expect(dbg.newestSamples).toBe(2)

    engine.pushBookSample(book, bars[0].time, base + 5_100) // 跨到下一个 5s 桶
    dbg = engine.getHeatRingDebug()
    expect(dbg.size).toBe(2)
    expect(dbg.newestSamples).toBe(1)

    engine.detach()
  })
})

/* ---------- issue #ofc-visual-parity Change 2：足迹中档密度层——单一 delta 标签 ---------- */

describe('足迹中档密度层：bid|ask 网格放不下时退化成单一 delta 标签', () => {
  it('网格因数字太宽被 measureText 判定放不下、但 bar 仍够宽时，画出居中的带符号 delta 标签', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    // 复用"数字实测放不下"用例的构造：barW=30 顶住 footprintDeltaLabelMinBarWidth(14) 和
    // footprintTextMinBarWidth(26) 两道前置筛，但巨量 bidVolume/askVolume 格式化后放不进网格。
    // 注意：levels 的 bidVolume/askVolume 被覆盖成巨量仅影响网格文本，bar.delta 字段本身
    // 还是 makeBars() 原始小数值算出来的（=10），所以 delta 标签量级很小，测的就是它放得下。
    const engine = new OrderflowChartEngine({ barWidthDefault: 30 })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(3).map((b) => ({
      ...b,
      levels: b.levels.map((lv) => ({ ...lv, bidVolume: 803_000, askVolume: 3_500_000 })),
    }))
    engine.setBars(bars, TICK)
    engine.setLast(bars[2].close)
    pumpFrame()

    const allTexts = texts(calls)
    // 网格数字确认放不下（既有回归的重申）
    expect(allTexts).not.toContain('803K')
    expect(allTexts).not.toContain('3.5M')
    // 中档密度层接管：三根 bar 的 delta 都是 10（原始小数值算出来的，未被覆盖）
    const lastBar = bars[2]
    const expectedDeltaText = `${lastBar.delta >= 0 ? '+' : ''}${fmtMagnitude(lastBar.delta)}`
    expect(expectedDeltaText).toBe('+10')
    expect(allTexts).toContain('+10')

    engine.detach()
  })

  it('bar 宽度低于 footprintDeltaLabelMinBarWidth 时，即使网格放不下也不画 delta 标签', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    // barW=10 < 包默认 footprintDeltaLabelMinBarWidth(14)——中档层的廉价前置筛直接拦下
    const engine = new OrderflowChartEngine({ barWidthDefault: 10 })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(3).map((b) => ({
      ...b,
      levels: b.levels.map((lv) => ({ ...lv, bidVolume: 803_000, askVolume: 3_500_000 })),
    }))
    engine.setBars(bars, TICK)
    engine.setLast(bars[2].close)
    pumpFrame()

    const allTexts = texts(calls)
    expect(allTexts).not.toContain('803K')
    expect(allTexts).not.toContain('+10')

    engine.detach()
  })

  it('bar 宽度足够画出完整 bid|ask 网格时（网格层接管），不画 delta 标签', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    // 默认 barWidthDefault=56 + makeBars() 原始小数值——网格数字放得下（既有用例已验证）
    const engine = new OrderflowChartEngine()
    engine.attach(canvas as unknown as HTMLCanvasElement)

    const bars = makeBars(12)
    engine.setBars(bars, TICK)
    engine.setLast(bars[11].close)
    pumpFrame()

    const allTexts = texts(calls)
    const lastBar = bars[11]
    // 网格数字确实画出来了（既有用例的断言，这里重申作为本用例的前提）
    for (const lv of lastBar.levels) {
      expect(allTexts).toContain(fmtMagnitude(lv.bidVolume))
      expect(allTexts).toContain(fmtMagnitude(lv.askVolume))
    }
    // delta 标签格式 "+10"/"-10" 一律没有出现——网格层接管时中档层完全不触发
    const deltaLike = allTexts.filter((tx) => /^[+-]\d/.test(tx))
    expect(deltaLike.length).toBe(0)

    engine.detach()
  })

  it('delta 标签按正负号使用 up/down 主题色，且贴着 bar 的 low 下方（不越过时间轴）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine({ barWidthDefault: 30 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    engine.setTheme({ up: '#00ff00', down: '#ff0000' })

    const bars = makeBars(3).map((b) => ({
      ...b,
      levels: b.levels.map((lv) => ({ ...lv, bidVolume: 803_000, askVolume: 3_500_000 })),
    }))
    engine.setBars(bars, TICK)
    engine.setLast(bars[2].close)
    pumpFrame()

    const deltaCall = calls.find((c) => c.fn === 'fillText' && c.args[0] === '+10')
    expect(deltaCall).toBeDefined()
    // delta=+10 为正 → 应该用 t.up（'#00ff00'）经 withAlpha(...,0.95) 转成的 rgba 字符串
    expect(deltaCall!.fillStyle).toBe('rgba(0, 255, 0, 0.95)')
    // y 坐标没有越过绘图区（plotH）——即没有和时间轴刻度重叠，同时确实画在 low 下方
    const geom = computeGeom(bars, bars[2].close, TICK)
    const deltaY = deltaCall!.args[2] as number
    expect(deltaY).toBeLessThanOrEqual(geom.plotH)
    expect(deltaY).toBeGreaterThan(geom.y(bars[2].low))

    engine.detach()
  })
})
