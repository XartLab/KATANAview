// engine.imbalance.test.ts —— 堆叠失衡渲染的无头回归（CERE-344；PRD v2 footprint-panel.md §6；TapeDelta Display 层 1–2 + ATAS 过滤）。
//
// 记录型 Canvas2D 替身，断言"画了什么"（与 engine.footprint.test.ts 同款）：
//   Cell Highlights：单行失衡该侧 chip alpha +0.15、堆叠 +0.35（钳到 1）并描 1px 同侧色边；失衡数字取失衡色；
//   Stack Bracket：买堆叠 `]` 竖线在 chip 右缘 + 2、卖堆叠 `[` 在左缘 − 2，三段 stroke，高度 = 堆叠区间，锚定起源 bar；只在 labels LOD；
//   Only stacked / min volume / min difference / Max Age / 总开关 / 自定义色 / setOptions 运行期改参 各自生效。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { FOOTPRINT_PALETTES } from './options'
import type { FootprintBar } from './types'

type Call = { fn: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; lineWidth?: number }

function makeRecorder() {
  const calls: Call[] = []
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args })
    }
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 0,
    globalAlpha: 1,
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    drawImage: rec('drawImage'),
    fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle }),
    strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle }),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: (...args: unknown[]) => calls.push({ fn: 'stroke', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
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
    style: { touchAction: '', cursor: '' },
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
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
})

afterEach(() => {
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

const TICK = 0.01
const T0 = 1_700_000_000

function bar(time: number, levels: Array<[price: number, bid: number, ask: number]>, oc: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: oc[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: oc[1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 买堆叠 bar：100.04..100.02 三档 ask 30 vs 下一档 bid 2（15×，diagonal）；100.00 单行卖失衡（bid 10 vs 上档 ask 2 = 5×）；POC = 100.04 */
function buyStackBar(time = T0): FootprintBar {
  return bar(
    time,
    [
      [100.04, 2, 30],
      [100.03, 2, 30],
      [100.02, 2, 30],
      [100.01, 2, 2],
      [100.0, 10, 2],
    ],
    [100.0, 100.04],
  )
}

/** 卖堆叠 bar：100.03..100.01 三档 bid 30 vs 上一档 ask 2（15×） */
function sellStackBar(time = T0): FootprintBar {
  return bar(
    time,
    [
      [100.04, 2, 2],
      [100.03, 30, 2],
      [100.02, 30, 2],
      [100.01, 30, 2],
      [100.0, 2, 2],
    ],
    [100.04, 100.0],
  )
}

const fills = (calls: Call[]) => calls.filter((c) => c.fn === 'fillRect')
const strokeRects = (calls: Call[]) => calls.filter((c) => c.fn === 'strokeRect')
const texts = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText')
const alphaOf = (style: string | undefined) => Number(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/.exec(style ?? '')?.[1] ?? NaN)
const rgbPrefix = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}
const P = FOOTPRINT_PALETTES.default
const BUY = rgbPrefix(P.buy)
const SELL = rgbPrefix(P.sell)
const WHITE = '#f2f2f2'
const isSell = (c: Call) => String(c.fillStyle).startsWith(SELL)
const isBuy = (c: Call) => String(c.fillStyle).startsWith(BUY)
const sortedAlphas = (arr: Call[]) => arr.map((c) => alphaOf(c.fillStyle)).sort((a, b) => a - b)
const near = (a: unknown, b: number) => Math.abs(Number(a) - b) < 1e-6
const movesAt = (calls: Call[], x: number) => calls.filter((c) => c.fn === 'moveTo' && near(c.args[0], x))
const linesAt = (calls: Call[], x: number) => calls.filter((c) => c.fn === 'lineTo' && near(c.args[0], x))
const expectAlphas = (arr: Call[], want: number[]) => {
  const got = sortedAlphas(arr)
  expect(got).toHaveLength(want.length)
  got.forEach((a, i) => expect(a).toBeCloseTo(want[i], 5))
}

/** 900×500 画布、bar 宽 80（labels LOD）：最右 bar x = 756，cx = 796，chip 列 766..826 */
function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas(900, 500)
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

function draw(engine: OrderflowChartEngine, bars: FootprintBar[] = [buyStackBar()]) {
  engine.setBars(bars, TICK)
  engine.setLast(100.02)
  pumpFrame()
}

const CX = 836 - 40
const CHIP_X = CX - 30
const CHIP_W = 60
/** 括号竖线（+0.5 像素对齐）：买 `]` 在 chip 右缘 + 2；卖 `[` 在左缘 − 2 */
const RIGHT_X = CHIP_X + CHIP_W + 2 + 0.5
const LEFT_X = CHIP_X - 2 + 0.5

// 基线（advanced bidAsk，本 bar 最大单边 30）：ask 条 100.03/100.02 归一 1 → 0.8，POC 行（100.04）0.55，其余 0.55；bid 条全 0.55
const BUY_BASE = [0.55, 0.55, 0.55, 0.8, 0.8]
const SELL_BASE = [0.55, 0.55, 0.55, 0.55, 0.55]
// 默认（highlights 开）：三档堆叠 ask 条 +0.35（0.55 → 0.9；0.8 → 1）；单行卖失衡 bid 条 +0.15
const BUY_TINTED = [0.55, 0.55, 0.9, 1, 1]
const SELL_TINTED = [0.55, 0.55, 0.55, 0.55, 0.7]

describe('Cell Highlights（PRD v2 §6 Display 层 1，默认开）', () => {
  it('堆叠 ask 条 +0.35（钳到 1）并各描 1px 买色边；单行卖失衡 bid 条 +0.15 无描边；失衡数字取失衡色，其余白', () => {
    const { engine, calls } = mount()
    draw(engine)
    expectAlphas(fills(calls).filter(isBuy), BUY_TINTED)
    expectAlphas(fills(calls).filter(isSell), SELL_TINTED)
    const edges = strokeRects(calls).filter((c) => c.strokeStyle === P.buy)
    expect(edges).toHaveLength(3)
    for (const e of edges) {
      expect(e.lineWidth).toBe(1)
      expect(Number(e.args[0])).toBeCloseTo(CX + 0.5, 5) // 买条以 cx 为左缘
      expect(Number(e.args[2])).toBeCloseTo(30 - 1, 5) // 满半宽 30 → strokeRect 宽 −1
    }
    expect(strokeRects(calls).some((c) => c.strokeStyle === P.sell)).toBe(false)
    // 数字：三档 ask 30 × ~100 → "3.0K" 买色；单行卖 bid 10 × 100 → "1.0K" 卖色；其余 "200" 白
    expect(texts(calls).filter((c) => c.args[0] === '3.0K').map((c) => c.fillStyle)).toEqual([P.buy, P.buy, P.buy])
    expect(texts(calls).find((c) => c.args[0] === '1.0K')?.fillStyle).toBe(P.sell)
    expect(texts(calls).filter((c) => c.args[0] === '200').every((c) => c.fillStyle === WHITE)).toBe(true)
    engine.detach()
  })

  it('onlyStacked（ATAS）：单行卖失衡不再加浓、数字不变色；堆叠照旧', () => {
    const { engine, calls } = mount({ imbalanceOnlyStacked: true })
    draw(engine)
    expectAlphas(fills(calls).filter(isBuy), BUY_TINTED)
    expectAlphas(fills(calls).filter(isSell), SELL_BASE)
    expect(texts(calls).find((c) => c.args[0] === '1.0K')?.fillStyle).toBe(WHITE)
    expect(strokeRects(calls).filter((c) => c.strokeStyle === P.buy)).toHaveLength(3)
    engine.detach()
  })

  it('min volume（ATAS Volume filter）：双边之和 < N 的档不判——20 淘汰单行卖档（12）；40 全部出局', () => {
    const a = mount({ imbalanceMinVolume: 20 })
    draw(a.engine)
    expectAlphas(fills(a.calls).filter(isBuy), BUY_TINTED)
    expectAlphas(fills(a.calls).filter(isSell), SELL_BASE)
    a.engine.detach()
    const b = mount({ imbalanceMinVolume: 40 })
    draw(b.engine)
    expectAlphas(fills(b.calls).filter(isBuy), BUY_BASE)
    expectAlphas(fills(b.calls).filter(isSell), SELL_BASE)
    expect(strokeRects(b.calls).some((c) => c.strokeStyle === P.buy)).toBe(false)
    b.engine.detach()
  })

  it('min difference（ATAS Minimum difference）：绝对差 < N 不触发——10 淘汰单行卖（10−2=8）；30 连堆叠（30−2=28）也出局', () => {
    const a = mount({ imbalanceMinDifference: 10 })
    draw(a.engine)
    expectAlphas(fills(a.calls).filter(isBuy), BUY_TINTED)
    expectAlphas(fills(a.calls).filter(isSell), SELL_BASE)
    a.engine.detach()
    const b = mount({ imbalanceMinDifference: 30 })
    draw(b.engine)
    expectAlphas(fills(b.calls).filter(isBuy), BUY_BASE)
    expectAlphas(fills(b.calls).filter(isSell), SELL_BASE)
    b.engine.detach()
  })

  it('highlights 关：alpha 回基线、无描边、数字全白（括号仍在）；总开关关：tint 与括号皆无', () => {
    const a = mount({ imbalanceCellHighlights: false })
    draw(a.engine)
    expectAlphas(fills(a.calls).filter(isBuy), BUY_BASE)
    expectAlphas(fills(a.calls).filter(isSell), SELL_BASE)
    expect(strokeRects(a.calls).some((c) => c.strokeStyle === P.buy)).toBe(false)
    expect(texts(a.calls).filter((c) => c.args[0] === '3.0K').every((c) => c.fillStyle === WHITE)).toBe(true)
    expect(movesAt(a.calls, RIGHT_X)).toHaveLength(3)
    a.engine.detach()
    const b = mount({ showImbalance: false })
    draw(b.engine)
    expectAlphas(fills(b.calls).filter(isBuy), BUY_BASE)
    expect(strokeRects(b.calls).some((c) => c.strokeStyle === P.buy)).toBe(false)
    expect(movesAt(b.calls, RIGHT_X)).toHaveLength(0)
    b.engine.detach()
  })

  it('自定义买色：描边 / 括号 / 数字用自定义色，chip 底色仍是色板买色；卖色空串回落色板', () => {
    const { engine, calls } = mount({ imbalanceBuyColor: '#123456', imbalanceSellColor: '' })
    draw(engine)
    expect(strokeRects(calls).filter((c) => c.strokeStyle === '#123456')).toHaveLength(3)
    expect(strokeRects(calls).some((c) => c.strokeStyle === P.buy)).toBe(false)
    expect(texts(calls).filter((c) => c.args[0] === '3.0K').map((c) => c.fillStyle)).toEqual(['#123456', '#123456', '#123456'])
    expect(texts(calls).find((c) => c.args[0] === '1.0K')?.fillStyle).toBe(P.sell)
    expectAlphas(fills(calls).filter(isBuy), BUY_TINTED)
    const first = calls.findIndex((c) => c.fn === 'moveTo' && near(c.args[0], RIGHT_X))
    const stroke = calls.slice(first).find((c) => c.fn === 'stroke')!
    expect(stroke.strokeStyle).toBe('#123456')
    engine.detach()
  })

  it('setOptions 运行期改 Min Rows 为 4：三档不再算堆叠 → 全部按单行 +0.15、无描边、无括号（缓存键含参数）', () => {
    const { engine, calls } = mount()
    draw(engine)
    calls.length = 0
    engine.setOptions({ stackedImbalanceMinCount: 4 })
    pumpFrame()
    expectAlphas(fills(calls).filter(isBuy), [0.55, 0.55, 0.7, 0.95, 0.95])
    expectAlphas(fills(calls).filter(isSell), SELL_TINTED)
    expect(strokeRects(calls).some((c) => c.strokeStyle === P.buy)).toBe(false)
    expect(movesAt(calls, RIGHT_X)).toHaveLength(0)
    engine.detach()
  })
})

describe('Stack Bracket（PRD v2 §6 Display 层 2，默认开）', () => {
  it('买堆叠 `]`：三段 stroke——竖线在 chip 右缘 + 2、顶/底短线 4px 朝左；高度 = 最高堆叠档 chip 顶边 .. 最低堆叠档底边；用买色', () => {
    const { engine, calls } = mount()
    draw(engine)
    const edges = strokeRects(calls).filter((c) => c.strokeStyle === P.buy)
    // strokeRect(x+0.5, y+0.5, w−1, h−1) → 堆叠区间 [minY, maxY + h]，括号坐标再 +0.5
    const top = Math.min(...edges.map((e) => Number(e.args[1]))) - 0.5
    const bottom = Math.max(...edges.map((e) => Number(e.args[1]))) - 0.5 + Number(edges[0].args[3]) + 1
    const moves = movesAt(calls, RIGHT_X)
    expect(moves).toHaveLength(3)
    expect(moves.map((m) => Number(m.args[1])).sort((a, b) => a - b)).toEqual([top + 0.5, top + 0.5, bottom + 0.5])
    const vertical = linesAt(calls, RIGHT_X)
    expect(vertical).toHaveLength(1)
    expect(Number(vertical[0].args[1])).toBeCloseTo(bottom + 0.5, 5)
    const arms = linesAt(calls, RIGHT_X - 4)
    expect(arms.map((m) => Number(m.args[1])).sort((a, b) => a - b)).toEqual([top + 0.5, bottom + 0.5])
    expect(bottom - top).toBeCloseTo(3 * Number(edges[0].args[3]) + 3 + 2, 5) // 三行 rowPx + 两条 1px 行距
    const first = calls.findIndex((c) => c.fn === 'moveTo' && near(c.args[0], RIGHT_X))
    const stroke = calls.slice(first).find((c) => c.fn === 'stroke')!
    expect(stroke.strokeStyle).toBe(P.buy)
    expect(stroke.lineWidth).toBe(1)
    // 左缘没有 `[`（单行卖失衡不出括号）
    expect(movesAt(calls, LEFT_X)).toHaveLength(0)
    engine.detach()
  })

  it('卖堆叠 `[`：竖线在起源 bar 的 chip 左缘 − 2、短线朝右；两根 bar 各自锚定自己的列，不前伸', () => {
    const { engine, calls } = mount()
    draw(engine, [sellStackBar(T0), buyStackBar(T0 + 60)])
    // 第 1 根 bar x = 676，chip 列 686..746 → `[` 在 684.5，短线到 688.5
    const leftX = 676 + 40 - 30 - 2 + 0.5
    expect(movesAt(calls, leftX)).toHaveLength(3)
    expect(linesAt(calls, leftX)).toHaveLength(1)
    expect(linesAt(calls, leftX + 4)).toHaveLength(2)
    const first = calls.findIndex((c) => c.fn === 'moveTo' && near(c.args[0], leftX))
    expect(calls.slice(first).find((c) => c.fn === 'stroke')!.strokeStyle).toBe(P.sell)
    // 第 2 根 bar 的 `]` 仍在自己的右缘
    expect(movesAt(calls, RIGHT_X)).toHaveLength(3)
    engine.detach()
  })

  it('Max Age 0：只有最新 bar 渲染失衡——旧 bar 的 `[` 与描边消失', () => {
    const { engine, calls } = mount({ imbalanceMaxAge: 0 })
    draw(engine, [sellStackBar(T0), buyStackBar(T0 + 60)])
    expect(movesAt(calls, 676 + 40 - 30 - 2 + 0.5)).toHaveLength(0)
    expect(strokeRects(calls).some((c) => c.strokeStyle === P.sell)).toBe(false)
    expect(movesAt(calls, RIGHT_X)).toHaveLength(3)
    engine.detach()
  })

  it('bracket 关：无括号但 tint / 描边仍在；LOD blocks（barW 40）：tint 仍在、括号不画', () => {
    const a = mount({ imbalanceStackBracket: false })
    draw(a.engine)
    expect(movesAt(a.calls, RIGHT_X)).toHaveLength(0)
    expect(strokeRects(a.calls).filter((c) => c.strokeStyle === P.buy)).toHaveLength(3)
    a.engine.detach()
    // barW 40：gap 10，chipW 30，chip 列 801..831 → `]` 本应在 833.5
    const b = mount({ barWidthDefault: 40 })
    draw(b.engine)
    expect(movesAt(b.calls, 836 - 40 + 20 - 15 + 30 + 2 + 0.5)).toHaveLength(0)
    expect(strokeRects(b.calls).filter((c) => c.strokeStyle === P.buy)).toHaveLength(3)
    expect(texts(b.calls).some((c) => c.args[0] === '3.0K')).toBe(false) // blocks：chip 无数字（轴刻度仍在）
    b.engine.detach()
  })
})
