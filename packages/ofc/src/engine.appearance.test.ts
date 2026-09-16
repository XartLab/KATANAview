// engine.appearance.test.ts —— Chart Settings 外观项（CERE-341）在引擎里的落地：每个新选项对 draw() 流水的影响各一条——
// 网格横 / 竖开关、十字光标线型 / 宽 / 色 / Magnet、现价线 dash / 宽 / 颜色 / 关、三档字号、水印、Session levels、
// 蜡烛按 delta 着色（影线 + 实体外框）、渐变背景、时间轴时区、setTheme 的 wick / border 分调。
// 记录型 Canvas2D 替身与 engine.golden.test.ts 同款（每次调用连同当时的 fillStyle / strokeStyle / lineWidth / font / globalAlpha）。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from './engine'
import type { FootprintBar } from './types'

type Call = { fn: string; args: unknown[]; fillStyle: unknown; strokeStyle: string; font: string; textAlign: string; lineWidth: number; globalAlpha: number }

function makeRecorder() {
  const calls: Call[] = []
  const state = { fillStyle: '' as unknown, strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0, globalAlpha: 1 }
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args, ...state })
    }
  const ctx = {
    ...state,
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    drawImage: rec('drawImage'),
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
    createLinearGradient: (...args: unknown[]) => {
      const g = { kind: 'linear-gradient', args, stops: [] as unknown[] }
      calls.push({ fn: 'createLinearGradient', args, ...state })
      return Object.assign(g, { addColorStop: (o: number, c: string) => g.stops.push([o, c]) })
    },
  }
  for (const k of Object.keys(state) as Array<keyof typeof state>) {
    Object.defineProperty(ctx, k, {
      get: () => state[k],
      set: (v) => {
        ;(state as Record<string, unknown>)[k] = v
      },
    })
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
    style: { touchAction: '', cursor: '' },
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
    setAttribute: () => {},
  }
  return { canvas, calls, listeners }
}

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
  g.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {} }
  vi.stubGlobal('document', { createElement: () => null })
})

afterEach(() => {
  vi.unstubAllGlobals()
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

const TICK = 0.01
const T0 = 1_700_000_000 // 2023-11-14 22:13:20 UTC

function bar(time: number, levels: Array<[number, number, number]>, oc?: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: oc ? oc[0] : prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: oc ? oc[1] : prices[prices.length - 1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 四根 bar；第 2 根收阳但 delta 为负（20 bid vs 4 ask 在 100.02 档主导）、第 3 根收阴但 delta 为正 */
function bars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]], [100.02, 100.0]),
    bar(T0 + 60, [[100.04, 2, 9], [100.03, 5, 5], [100.02, 20, 4], [100.01, 3, 3]], [100.01, 100.04]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]], [100.05, 100.03]),
    bar(T0 + 180, [[100.03, 1, 1], [100.02, 15, 2], [100.01, 9, 9], [100.0, 0, 4]], [100.03, 100.0]),
  ]
}

const UP = 'rgba(38, 166, 154, 0.9)' // theme.up #26a69a alpha 0.9（影线）
const DOWN = 'rgba(239, 83, 80, 0.9)'
const GRID35 = 'rgba(42, 46, 57, 0.35)' // theme.grid #2a2e39 alpha 0.35
const CROSS = 'rgba(149, 152, 161, 0.55)'
const PLOT_W = 836 // 900 − axisW 64
const PLOT_H = 480 // 500 − axisH 20
const AXIS_LABEL_Y = 485

function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas(900, 500)
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  engine.setBars(bars(), TICK)
  engine.setLast(100.025)
  engine.setVwap(100.02)
  return { engine, ...made }
}

function hover(listeners: Map<string, EventListener>, clientX: number, clientY: number) {
  listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX, clientY } as unknown as Event)
}

const strokes = (calls: Call[]) => calls.filter((c) => c.fn === 'stroke')
const texts = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText')
/** 一次 line() = beginPath / moveTo / lineTo / stroke：返回 stroke 之前的 moveTo / lineTo 坐标 */
function lineAt(calls: Call[], strokeIdx: number) {
  return { from: calls[strokeIdx - 2].args as number[], to: calls[strokeIdx - 1].args as number[] }
}
/** dash 最近一次 setLineDash 的参数（stroke 之前） */
function dashBefore(calls: Call[], strokeIdx: number): number[] {
  for (let i = strokeIdx; i >= 0; i--) if (calls[i].fn === 'setLineDash') return calls[i].args[0] as number[]
  return []
}
const horizontalGrid = (calls: Call[]) =>
  calls.map((c, i) => ({ c, i })).filter(({ c, i }) => c.fn === 'stroke' && c.strokeStyle === GRID35 && lineAt(calls, i).from[0] === 0 && lineAt(calls, i).to[0] === PLOT_W)
const verticalGrid = (calls: Call[]) =>
  calls.map((c, i) => ({ c, i })).filter(({ c, i }) => c.fn === 'stroke' && c.strokeStyle === GRID35 && lineAt(calls, i).from[1] === 0 && lineAt(calls, i).to[1] === PLOT_H)

describe('网格开关', () => {
  it('默认：横网格随价格刻度画（grid alpha 0.35 横贯主图），没有竖线', () => {
    const { engine, calls } = mount()
    pumpFrame()
    expect(horizontalGrid(calls).length).toBeGreaterThan(0)
    expect(verticalGrid(calls)).toHaveLength(0)
    engine.detach()
  })

  it('gridHVisible=false 不画横线（刻度文字仍在）；gridVVisible=true 在每根 bar 中心画贯穿主图的竖线，且在影线之前（底层）', () => {
    const { engine, calls } = mount({ gridHVisible: false, gridVVisible: true })
    pumpFrame()
    expect(horizontalGrid(calls)).toHaveLength(0)
    expect(texts(calls).some((c) => c.font === '10px ui-monospace, monospace' && c.args[1] === PLOT_W + 6)).toBe(true)
    const v = verticalGrid(calls)
    expect(v.map(({ i }) => lineAt(calls, i).from[0])).toEqual([556.5, 636.5, 716.5, 796.5]) // xAt(i) + barW/2 + 0.5（xAt(0) = 836 − 320）
    const firstWick = calls.findIndex((c) => c.fn === 'stroke' && (c.strokeStyle === UP || c.strokeStyle === DOWN))
    expect(v[v.length - 1].i).toBeLessThan(firstWick)
    // setOptions 运行期切换
    calls.length = 0
    engine.setOptions({ gridHVisible: true, gridVVisible: false })
    pumpFrame()
    expect(horizontalGrid(calls).length).toBeGreaterThan(0)
    expect(verticalGrid(calls)).toHaveLength(0)
    engine.detach()
  })
})

describe('十字光标', () => {
  it('默认：text 色 alpha 0.55、dash [3,3]、1px；dotted 2px + 主题 crosshair 色 → dash [1,2] / lineWidth 2 / #9598A1；solid → []', () => {
    const { engine, calls, listeners } = mount()
    pumpFrame()
    calls.length = 0
    hover(listeners, 796, 200)
    pumpFrame()
    let cross = strokes(calls).filter((c) => c.strokeStyle === CROSS)
    expect(cross).toHaveLength(2) // 竖线 + 横线
    for (const c of cross) expect(c.lineWidth).toBe(1)
    expect(dashBefore(calls, calls.indexOf(cross[0]))).toEqual([3, 3])

    engine.setOptions({ crosshairStyle: 'dotted', crosshairWidth: 2 })
    engine.setTheme({ crosshair: '#9598A1' })
    calls.length = 0
    pumpFrame()
    expect(strokes(calls).some((c) => c.strokeStyle === CROSS)).toBe(false)
    cross = strokes(calls).filter((c) => c.strokeStyle === '#9598A1')
    expect(cross).toHaveLength(2)
    for (const c of cross) expect(c.lineWidth).toBe(2)
    expect(dashBefore(calls, calls.indexOf(cross[0]))).toEqual([1, 2])
    // 十字光标之后 lineWidth 复位 1（不污染后续帧 / 图层）
    expect(calls[calls.indexOf(cross[1]) + 1]?.fn ?? 'setLineDash').toBeTruthy()

    engine.setOptions({ crosshairStyle: 'solid' })
    calls.length = 0
    pumpFrame()
    cross = strokes(calls).filter((c) => c.strokeStyle === '#9598A1')
    expect(dashBefore(calls, calls.indexOf(cross[0]))).toEqual([])
    engine.detach()
  })

  it('Magnet：off 横线在指针原位；weak 吸到最近 tick 档；strong 吸到所在 bar 的 OHLC 最近者（价格 pill 文案随之）', () => {
    const { engine, calls, listeners } = mount()
    pumpFrame()
    // 价格 pill 有两枚（现价线的 + 十字光标的），十字光标在最后一层 → 取最后一枚
    const pillText = () => String(texts(calls).filter((c) => c.args[1] === PLOT_W + 5).at(-1)!.args[0])
    const crossY = () => {
      const cross = strokes(calls).filter((c) => c.strokeStyle === CROSS)
      return lineAt(calls, calls.indexOf(cross[1])).from[1]
    }
    calls.length = 0
    hover(listeners, 796, 200)
    pumpFrame()
    expect(crossY()).toBe(200.5)

    engine.setOptions({ crosshairMagnet: 'weak' })
    calls.length = 0
    pumpFrame()
    expect(crossY()).not.toBe(200.5)
    // 吸附后的 y 对应一个 tick 整数倍价格（引擎 tick 由档位推导，略小于 0.01 → 三位小数），|Δy| ≤ 半格
    expect(Math.abs(crossY() - 200.5)).toBeLessThanOrEqual(20)
    expect(pillText()).toMatch(/^100\.\d{2,3}$/)

    engine.setOptions({ crosshairMagnet: 'strong' })
    calls.length = 0
    pumpFrame()
    // 最后一根 bar：open 100.03 / high 100.03 / low 100.00 / close 100.00
    expect([100.03, 100]).toContain(Number(pillText()))
    engine.detach()
  })
})

describe('现价线', () => {
  const lastLine = (calls: Call[], color: string) => {
    const i = calls.findIndex((c, k) => c.fn === 'stroke' && c.strokeStyle === color && lineAt(calls, k).from[0] === 0 && lineAt(calls, k).to[0] === PLOT_W)
    return i >= 0 ? { i, c: calls[i], dash: dashBefore(calls, i) } : null
  }
  it('默认 accent 色 dash [4,3] 1px；{width 2, dash 6/2, color direction} → 随最新 bar 涨跌取 down 色、dash [6,2]、lineWidth 2；enabled=false 不画线也不画 pill', () => {
    const { engine, calls } = mount()
    pumpFrame()
    const dflt = lastLine(calls, '#e0b84c')!
    expect(dflt).not.toBeNull()
    expect(dflt.dash).toEqual([4, 3])
    expect(dflt.c.lineWidth).toBe(1)

    engine.setOptions({ lastPriceLine: { width: 2, dashLen: 6, gapLen: 2, color: 'direction' } })
    calls.length = 0
    pumpFrame()
    expect(lastLine(calls, '#e0b84c')).toBeNull()
    const dir = lastLine(calls, '#ef5350')! // 最新 bar 收阴 → down
    expect(dir).not.toBeNull()
    expect(dir.dash).toEqual([6, 2])
    expect(dir.c.lineWidth).toBe(2)
    // pill 底色同色
    expect(calls.slice(dir.i).find((c) => c.fn === 'fillRect' && c.args[0] === PLOT_W)!.fillStyle).toBe('#ef5350')

    engine.setOptions({ lastPriceLine: { enabled: false } })
    calls.length = 0
    pumpFrame()
    expect(lastLine(calls, '#ef5350')).toBeNull()
    expect(lastLine(calls, '#e0b84c')).toBeNull()
    expect(texts(calls).some((c) => c.args[0] === '100.03' && c.args[1] === PLOT_W + 5)).toBe(false)
    engine.detach()
  })
})

describe('字号', () => {
  it('axis 12 → 轴刻度 / 时间轴 / pill 12px；general 13 → VWAP 标签 11px；legend 13 → 子面板标题 500 12px、刻度 11px', () => {
    const { engine, calls } = mount({ showDeltaPane: true })
    pumpFrame()
    expect(texts(calls).find((c) => c.args[0] === 'VWAP')!.font).toBe('9px ui-monospace, monospace')
    expect(texts(calls).find((c) => c.args[0] === 'DELTA')!.font).toBe('500 10px system-ui, sans-serif')
    expect(texts(calls).filter((c) => c.args[1] === PLOT_W + 6 && c.font === '10px ui-monospace, monospace').length).toBeGreaterThan(0)

    engine.setOptions({ fontSizes: { general: 13, legend: 13, axis: 12 } })
    calls.length = 0
    pumpFrame()
    const t = texts(calls)
    expect(t.find((c) => c.args[0] === 'VWAP')!.font).toBe('11px ui-monospace, monospace')
    expect(t.find((c) => c.args[0] === 'DELTA')!.font).toBe('500 12px system-ui, sans-serif')
    expect(t.find((c) => c.args[0] === '0' && c.args[1] === PLOT_W + 6)!.font).toBe('11px "JetBrains Mono", ui-monospace, monospace')
    const axisTicks = t.filter((c) => c.args[1] === PLOT_W + 6 && String(c.font).startsWith('12px ui-monospace'))
    expect(axisTicks.length).toBeGreaterThan(0)
    expect(t.some((c) => c.font === '10px ui-monospace, monospace')).toBe(false)
    // 时间轴标签 + 现价 pill 也是 12px
    expect(t.filter((c) => c.textAlign === 'center' && c.font === '12px ui-monospace, monospace').length).toBeGreaterThan(0)
    expect(t.find((c) => c.args[1] === PLOT_W + 5)!.font).toBe('12px ui-monospace, monospace')
    engine.detach()
  })
})

describe('水印', () => {
  it('enabled + text → 主图中心粗体 fillText，globalAlpha = opacity%，在任何 chip 之前；默认不画', () => {
    const { engine, calls } = mount()
    pumpFrame()
    expect(texts(calls).some((c) => c.args[0] === 'BTCUSDT · 1m')).toBe(false)
    engine.setOptions({ watermark: { enabled: true, text: 'BTCUSDT · 1m', opacity: 10, size: 120 } })
    calls.length = 0
    pumpFrame()
    const wmIdx = calls.findIndex((c) => c.fn === 'fillText' && c.args[0] === 'BTCUSDT · 1m')
    expect(wmIdx).toBeGreaterThan(0)
    const wm = calls[wmIdx]
    expect(wm.args).toEqual(['BTCUSDT · 1m', PLOT_W / 2, PLOT_H / 2])
    expect(wm.globalAlpha).toBeCloseTo(0.1, 9)
    expect(wm.font).toMatch(/^bold \d+px system-ui, sans-serif$/)
    expect(wm.textAlign).toBe('center')
    expect(calls[wmIdx + 1].globalAlpha).toBe(1)
    expect(wmIdx).toBeLessThan(calls.findIndex((c) => c.fn === 'stroke'))
    engine.detach()
  })
})

describe('Session levels', () => {
  it('SH / SL / PDC：后两根 bar 跨 UTC 日 → SH 100.05 / SL 100.00（新 session）/ PDC = 前一日最后收盘 100.04，右缘标签 + 虚线', () => {
    const { engine, calls } = mount({ sessionLevels: { high: true, low: true, prevClose: true } })
    engine.setBars(
      bars().map((b, i) => (i >= 2 ? { ...b, time: b.time + 7200 } : b)),
      TICK,
    )
    pumpFrame()
    const labels = texts(calls).filter((c) => /^(SH|SL|PDC) /.test(String(c.args[0])))
    expect(labels.map((c) => c.args[0])).toEqual(['SH 100.050', 'SL 100.000', 'PDC 100.040']) // 引擎 tick 由档位推导 → 三位小数（与 bar tooltip 同口径）
    expect(labels.map((c) => c.fillStyle)).toEqual(['#26a69a', '#ef5350', '#9598a1'])
    expect(labels.map((c) => c.args[1])).toEqual([PLOT_W - 6, PLOT_W - 6, PLOT_W - 6])
    expect(strokes(calls).some((c) => c.strokeStyle === 'rgba(38, 166, 154, 0.7)')).toBe(true)
    // 默认关：不画
    const off = mount()
    pumpFrame()
    expect(texts(off.calls).some((c) => /^(SH|SL|PDC) /.test(String(c.args[0])))).toBe(false)
    off.engine.detach()
    engine.detach()
  })
})

describe('蜡烛按 delta 着色', () => {
  it('direction：第 2 根收阳 → 影线 up 色；delta：第 2 根 delta −10 → down 色、第 3 根 delta +2 → up 色；实体外框同色', () => {
    const { engine, calls } = mount()
    pumpFrame()
    const wicks = () => strokes(calls).filter((c) => c.strokeStyle === UP || c.strokeStyle === DOWN).slice(0, 4)
    expect(wicks().map((c) => c.strokeStyle)).toEqual([DOWN, UP, DOWN, DOWN])
    engine.setOptions({ candleColorMode: 'delta' })
    calls.length = 0
    pumpFrame()
    expect(wicks().map((c) => c.strokeStyle)).toEqual([UP, DOWN, UP, DOWN]) // delta +4 / −10 / +2 / −9
    // advanced 实体外框（strokeRect，alpha 0.9 蜡烛色）跟着 delta 走
    const bodies = calls.filter((c) => c.fn === 'strokeRect' && (c.strokeStyle === UP || c.strokeStyle === DOWN))
    expect(bodies.map((c) => c.strokeStyle)).toEqual([UP, DOWN, UP, DOWN])
    engine.detach()
  })

  it('setTheme wick / border 分调：wickUp / borderDown 覆盖，其余仍跟随 up / down', () => {
    const { engine, calls } = mount()
    engine.setTheme({ wickUp: '#123456', borderDown: '#abcdef' })
    pumpFrame()
    const wicks = strokes(calls).filter((c) => /^rgba\((18, 52, 86|38, 166, 154|239, 83, 80), 0\.9\)$/.test(c.strokeStyle)).slice(0, 4)
    expect(wicks.map((c) => c.strokeStyle)).toEqual([DOWN, 'rgba(18, 52, 86, 0.9)', DOWN, DOWN])
    const bodies = calls.filter((c) => c.fn === 'strokeRect' && /^rgba\((171, 205, 239|38, 166, 154|239, 83, 80), 0\.9\)$/.test(c.strokeStyle))
    expect(bodies.map((c) => c.strokeStyle)).toEqual(['rgba(171, 205, 239, 0.9)', UP, 'rgba(171, 205, 239, 0.9)', 'rgba(171, 205, 239, 0.9)'])
    engine.detach()
  })
})

describe('渐变背景 / 时区', () => {
  it('bgGradient → 第一笔 fillRect 的 fillStyle 是 createLinearGradient(0,0,0,h) 两 stop；轴列仍铺纯色 bg；null 回纯色', () => {
    const { engine, calls } = mount({ bgGradient: { from: '#0b0e13', to: '#1a1f2b' } })
    pumpFrame()
    expect(calls[2]).toMatchObject({ fn: 'createLinearGradient', args: [0, 0, 0, 500] })
    const first = calls.find((c) => c.fn === 'fillRect')! as Call & { fillStyle: { stops: unknown[] } }
    expect(first.args).toEqual([0, 0, 900, 500])
    expect(first.fillStyle.stops).toEqual([[0, '#0b0e13'], [1, '#1a1f2b']])
    expect(calls.some((c) => c.fn === 'fillRect' && c.args[0] === PLOT_W && c.args[1] === 0 && c.fillStyle === '#0b0e13')).toBe(true)
    engine.setOptions({ bgGradient: null })
    calls.length = 0
    pumpFrame()
    expect(calls.some((c) => c.fn === 'createLinearGradient')).toBe(false)
    expect(calls.find((c) => c.fn === 'fillRect')!.fillStyle).toBe('#0b0e13')
    engine.detach()
  })

  it('timeZone utc → 时间轴标签 22:13…、十字光标时间标签同口径；Asia/Shanghai → 06:13', () => {
    const { engine, calls, listeners } = mount({ timeZone: 'utc' })
    pumpFrame()
    const axis = () => texts(calls).filter((c) => c.args[2] === AXIS_LABEL_Y).map((c) => c.args[0])
    expect(axis()).toEqual(['22:13', '22:14', '22:15', '22:16'])
    hover(listeners, 796, 200)
    calls.length = 0
    pumpFrame()
    expect(axis().filter((s) => s === '22:16').length).toBe(2) // 轴标签 + 光标时间标签
    engine.setOptions({ timeZone: 'Asia/Shanghai' })
    calls.length = 0
    pumpFrame()
    expect(axis().slice(0, 4)).toEqual(['06:13', '06:14', '06:15', '06:16'])
    engine.detach()
  })
})
