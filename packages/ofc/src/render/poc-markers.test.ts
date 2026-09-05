// render/poc-markers.test.ts —— POC 叠加件（CERE-331）判据：
//  - POC Marker 四态：off 无附加元素 / glow 一圈 4px alpha 0.35 描边 / ticks 左右各 6px 短横 / both 两者；blocks LOD 不画 ticks；
//  - bar 级 Value Area：已知三档 bar 的 VAH/VAL 与 volume-profile.ts 的贪心 VA（isVa 行）同口径；pct 100 / 1 边界；POC 找不到时退回最大量行；
//  - VA 标记几何：VAH/VAL 两块实心 + 之间细轨，同行时只一块；
//  - developing POC：点数 = bar 数、累计 POC 只在严格更大时跳、session 边界重置；
//  - 三个绘制函数在记录型 Canvas2D 替身上的调用流水。

import { describe, expect, it } from 'vitest'
import { withAlpha } from '../paint'
import type { EngineTheme, FootprintBar } from '../types'
import { buildVolumeProfile, VRVP_POC_GOLD } from '../volume-profile'
import type { MainView } from './layers'
import {
  barValueArea,
  developingPocSeries,
  drawDevelopingPoc,
  drawPocMarkElements,
  drawSessionValueArea,
  layoutPocMarker,
  pocGlowOutline,
  pocMarkerWants,
  pocTickLines,
  valueAreaMarks,
  POC_GLOW_ALPHA,
  POC_GLOW_PX,
  POC_TICK_LEN,
  POC_TICK_WIDTH,
  SESSION_POC_DASH,
  SESSION_VA_DASH,
  VA_CAP_ALPHA,
  VA_MARK_W,
  VA_RAIL_ALPHA,
} from './poc-markers'

const GOLD = '#E4B33D'
const RECT = { x: 766, y: 176, w: 60, h: 23 }
const TICK = 0.01
const T0 = 1_700_000_000
const DAY = 86_400

function lv(price: number, bid: number, ask: number) {
  return { price, bidVolume: bid, askVolume: ask }
}

function makeBar(time: number, levels: Array<[number, number, number]>): FootprintBar {
  const ls = levels.map(([p, b, a]) => lv(p, b, a))
  const prices = ls.map((l) => l.price)
  let poc = ls[0]
  for (const l of ls) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = ls.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = ls.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    levels: ls,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 三档：100.02 = 10 / 100.01 = 30（POC）/ 100.00 = 10，总量 50 → 70% 目标 35 */
const THREE = [
  { price: 100.02, total: 10 },
  { price: 100.01, total: 30 },
  { price: 100.0, total: 10 },
]

type Call = { fn: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; lineWidth?: number; font?: string }
function makeRecorder() {
  const calls: Call[] = []
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 1,
    fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle }),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, font: ctx.font }),
    beginPath: (...args: unknown[]) => calls.push({ fn: 'beginPath', args }),
    moveTo: (...args: unknown[]) => calls.push({ fn: 'moveTo', args }),
    lineTo: (...args: unknown[]) => calls.push({ fn: 'lineTo', args }),
    stroke: (...args: unknown[]) => calls.push({ fn: 'stroke', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
    setLineDash: (...args: unknown[]) => calls.push({ fn: 'setLineDash', args }),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const THEME = { text: '#9598a1', accent: '#e0b84c' } as EngineTheme
function view(over: Partial<MainView> = {}): MainView {
  const lo = 99.9
  const hi = 100.1
  const plotH = 400
  return {
    t: THEME,
    vis: [],
    lo,
    hi,
    plotW: 800,
    plotH,
    barW: 80,
    tick: TICK,
    rawCellH: 20,
    y: (p) => plotH - ((p - lo) / (hi - lo)) * plotH,
    xAt: (i) => 800 - (4 - i) * 80,
    ...over,
  }
}

describe('POC Marker 四态（PRD §7）', () => {
  it('pocMarkerWants：off 无 / glow 只光晕 / ticks 只短横 / both 两者', () => {
    expect(pocMarkerWants('off')).toEqual({ glow: false, ticks: false })
    expect(pocMarkerWants('glow')).toEqual({ glow: true, ticks: false })
    expect(pocMarkerWants('ticks')).toEqual({ glow: false, ticks: true })
    expect(pocMarkerWants('both')).toEqual({ glow: true, ticks: true })
  })

  it('glow：路径外扩 2.5px、lineWidth 4、同色 alpha 0.35——描边整段落在 chip 外 [0, 4px]', () => {
    const g = pocGlowOutline(RECT, GOLD, withAlpha)
    expect(POC_GLOW_PX).toBe(4)
    expect(POC_GLOW_ALPHA).toBe(0.35)
    expect(g).toEqual({ x: 763.5, y: 173.5, w: 65, h: 28, color: 'rgba(228, 179, 61, 0.35)', width: 4 })
    // engine 画 strokeRect(x+0.5, y+0.5, w−1, h−1)：路径左缘 764 = chip 左缘 − 2，±2 描边 → [762, 766] 恰好贴着 chip 左缘
    expect(g.x + 0.5).toBe(RECT.x - POC_GLOW_PX / 2)
  })

  it('ticks：POC 行垂直中心，chip 左右各 6px、2px 粗、离 chip 1px', () => {
    const t = pocTickLines(RECT, GOLD)
    expect(POC_TICK_LEN).toBe(6)
    expect(POC_TICK_WIDTH).toBe(2)
    expect(t).toEqual([
      { x1: 759, y1: 188, x2: 765, y2: 188, color: GOLD, width: 2 },
      { x1: 827, y1: 188, x2: 833, y2: 188, color: GOLD, width: 2 },
    ])
    for (const l of t) expect(l.x2 - l.x1).toBe(POC_TICK_LEN)
  })

  it('layoutPocMarker：四态元素集合；blocks LOD 下 ticks 不画（bar 间距放不下），glow 照画', () => {
    expect(layoutPocMarker(RECT, 'off', 'labels', GOLD, withAlpha)).toEqual({ glow: null, ticks: [] })
    const glow = layoutPocMarker(RECT, 'glow', 'labels', GOLD, withAlpha)
    expect(glow.glow?.width).toBe(4)
    expect(glow.ticks).toEqual([])
    const ticks = layoutPocMarker(RECT, 'ticks', 'labels', GOLD, withAlpha)
    expect(ticks.glow).toBeNull()
    expect(ticks.ticks).toHaveLength(2)
    const both = layoutPocMarker(RECT, 'both', 'labels', GOLD, withAlpha)
    expect(both.glow?.width).toBe(4)
    expect(both.ticks).toHaveLength(2)
    const blocks = layoutPocMarker(RECT, 'both', 'blocks', GOLD, withAlpha)
    expect(blocks.glow?.width).toBe(4)
    expect(blocks.ticks).toEqual([])
  })
})

describe('bar 级 Value Area（ATAS；与 volume-profile.ts 贪心规则同口径）', () => {
  it('三档 bar 70%：POC 30 < 35 → 上下各 10 相等取上侧 → VAH 100.02 / VAL 100.01', () => {
    const va = barValueArea(THREE, 100.01, 70)!
    expect(va).toEqual({ vah: 100.02, val: 100.01, prices: [100.01, 100.02] })
  })

  it('与 buildVolumeProfile 的 isVa 行完全一致（同一根三档 bar，tick 0.01 → 每档一桶）', () => {
    const bar = makeBar(T0, [
      [100.02, 4, 6],
      [100.01, 12, 18],
      [100.0, 7, 3],
    ])
    const vp = buildVolumeProfile([bar], TICK)
    const va = barValueArea(bar.levels.map((l) => ({ price: l.price, total: l.bidVolume + l.askVolume })), bar.pocPrice, 70)!
    const vaBins = vp.bins.filter((b) => b.isVa).map((b) => b.price)
    expect(vaBins).toHaveLength(va.prices.length)
    vaBins.forEach((p, i) => expect(p).toBeCloseTo(va.prices[i], 9))
    // VRVP 给行外沿（±半桶），bar 级给行档位价：VAH/VAL 各差半个 tick
    expect(vp.vah).toBeCloseTo(va.vah + TICK / 2, 9)
    expect(vp.val).toBeCloseTo(va.val - TICK / 2, 9)
  })

  it('四档 10/40/30/20（volume-profile.test 的 FOUR 口径）：70% → [101, 102]；100% 全部；1% 只剩 POC', () => {
    const rows = [
      { price: 100, total: 10 },
      { price: 101, total: 40 },
      { price: 102, total: 30 },
      { price: 103, total: 20 },
    ]
    expect(barValueArea(rows, 101, 70)).toEqual({ vah: 102, val: 101, prices: [101, 102] })
    expect(barValueArea(rows, 101, 100)).toEqual({ vah: 103, val: 100, prices: [100, 101, 102, 103] })
    expect(barValueArea(rows, 101, 1)).toEqual({ vah: 101, val: 101, prices: [101] })
    // 越界百分比钳到 1–100
    expect(barValueArea(rows, 101, 500)!.prices).toHaveLength(4)
  })

  it('pocPrice 不在行里 → 退回量最大的行；空行 → null；顺序无关', () => {
    expect(barValueArea([...THREE].reverse(), 100.01, 70)).toEqual({ vah: 100.02, val: 100.01, prices: [100.01, 100.02] })
    expect(barValueArea(THREE, 123, 70)).toEqual({ vah: 100.02, val: 100.01, prices: [100.01, 100.02] })
    expect(barValueArea([], 100, 70)).toBeNull()
    expect(barValueArea([{ price: 100, total: 0 }], 100, 70)).toBeNull()
  })

  it('valueAreaMarks：VAH/VAL 两块 3px 实心 + 之间细轨，贴 chip 左缘外；同行只一块', () => {
    const marks = valueAreaMarks({ y: 152, h: 23 }, { y: 200, h: 23 }, 766, GOLD, withAlpha)
    expect(VA_MARK_W).toBe(3)
    expect(marks).toEqual([
      { x: 762, y: 152, w: 3, h: 23, color: withAlpha(GOLD, VA_CAP_ALPHA) },
      { x: 762, y: 175, w: 3, h: 25, color: withAlpha(GOLD, VA_RAIL_ALPHA) },
      { x: 762, y: 200, w: 3, h: 23, color: withAlpha(GOLD, VA_CAP_ALPHA) },
    ])
    expect(valueAreaMarks({ y: 176, h: 23 }, { y: 176, h: 23 }, 766, GOLD, withAlpha)).toHaveLength(1)
  })
})

describe('developing POC', () => {
  it('点数 = bar 数；累计 POC 只在严格更大时跳（相等保留现值）', () => {
    const bars = [
      makeBar(T0, [[100.01, 15, 15]]), // 100.01 = 30
      makeBar(T0 + 60, [[100.02, 20, 20], [100.01, 2, 3]]), // 100.02 = 40 > 35 → 跳到 100.02
      makeBar(T0 + 120, [[100.01, 5, 0]]), // 100.01 = 40 == 40 → 保留 100.02
      makeBar(T0 + 180, [[100.01, 1, 0]]), // 100.01 = 41 > 40 → 100.01
    ]
    const s = developingPocSeries(bars, TICK)
    expect(s).toHaveLength(bars.length)
    expect(s.map((p) => p.price)).toEqual([100.01, 100.02, 100.02, 100.01])
    expect(s.map((p) => p.sessionStart)).toEqual([true, false, false, false])
  })

  it('session（UTC 日）边界重置累计；起点无成交时 price 为 null', () => {
    const s0 = Math.floor(T0 / DAY) * DAY
    const bars = [
      makeBar(s0 + 100, [[100.05, 50, 50]]),
      makeBar(s0 + 160, [[100.01, 1, 1]]),
      makeBar(s0 + DAY, [[100.01, 1, 1]]), // 新 session：累计清零 → POC 100.01
      makeBar(s0 + DAY + 60, [[100.02, 0, 0]]), // 无量：沿用 100.01
    ]
    const s = developingPocSeries(bars, TICK)
    expect(s.map((p) => p.price)).toEqual([100.05, 100.05, 100.01, 100.01])
    expect(s.map((p) => p.sessionStart)).toEqual([true, false, true, false])
    const empty = developingPocSeries([makeBar(s0, [[100.0, 0, 0]])], TICK)
    expect(empty).toEqual([{ price: null, sessionStart: true }])
  })
})

describe('绘制函数（记录型替身）', () => {
  it('drawPocMarkElements：标记 fillRect 带色、ticks 2px 线段、结束把 lineWidth 复位为 1', () => {
    const { ctx, calls } = makeRecorder()
    drawPocMarkElements(ctx, [{ x: 762, y: 152, w: 3, h: 23, color: 'rgba(1, 2, 3, 0.85)' }], pocTickLines(RECT, GOLD))
    expect(calls.filter((c) => c.fn === 'fillRect')).toEqual([{ fn: 'fillRect', args: [762, 152, 3, 23], fillStyle: 'rgba(1, 2, 3, 0.85)' }])
    const strokes = calls.filter((c) => c.fn === 'stroke')
    expect(strokes).toHaveLength(2)
    for (const s of strokes) expect(s).toMatchObject({ strokeStyle: GOLD, lineWidth: 2 })
    expect(calls.filter((c) => c.fn === 'moveTo').map((c) => c.args)).toEqual([[759, 188], [827, 188]])
    expect(ctx.lineWidth).toBe(1)
  })

  it('drawSessionValueArea：VAH / POC / VAL 三条跨图虚线（VA [2,3] 淡金、POC [6,3] 金）+ 左缘文字；范围外的行不画', () => {
    const { ctx, calls } = makeRecorder()
    const vp = buildVolumeProfile([makeBar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]])], TICK)
    drawSessionValueArea(ctx, view(), vp)
    const strokes = calls.filter((c) => c.fn === 'stroke')
    expect(strokes).toHaveLength(3)
    expect(strokes.map((s) => s.strokeStyle)).toEqual([withAlpha(VRVP_POC_GOLD, 0.45), withAlpha(VRVP_POC_GOLD, 0.7), withAlpha(VRVP_POC_GOLD, 0.45)])
    expect(calls.filter((c) => c.fn === 'setLineDash').map((c) => c.args[0])).toEqual([[...SESSION_VA_DASH], [], [...SESSION_POC_DASH], [], [...SESSION_VA_DASH], []])
    expect(calls.filter((c) => c.fn === 'fillText').map((c) => c.args[0])).toEqual(['VAH', 'POC', 'VAL'])
    // 线横贯绘图区 0..plotW
    for (const m of calls.filter((c) => c.fn === 'moveTo')) expect(m.args[0]).toBe(0)
    for (const l of calls.filter((c) => c.fn === 'lineTo')) expect(l.args[0]).toBe(800)
    // 价格范围不含 profile → 一条都不画
    const out = makeRecorder()
    drawSessionValueArea(out.ctx, view({ lo: 200, hi: 201 }), vp)
    expect(out.calls.filter((c) => c.fn === 'stroke')).toHaveLength(0)
  })

  it('drawDevelopingPoc：bar 中心 × yOf(price) 折线，session 边界与 null 点断开', () => {
    const { ctx, calls } = makeRecorder()
    const series = [
      { price: 100.01, sessionStart: true },
      { price: 100.02, sessionStart: false },
      { price: null, sessionStart: false },
      { price: 100.03, sessionStart: true },
    ]
    const v = view({ vis: new Array(4).fill(null) as unknown as FootprintBar[] })
    drawDevelopingPoc(ctx, v, series, 0, (p) => Math.round(p * 100))
    expect(calls.filter((c) => c.fn === 'moveTo').map((c) => c.args)).toEqual([
      [520, 10001],
      [760, 10003],
    ])
    expect(calls.filter((c) => c.fn === 'lineTo').map((c) => c.args)).toEqual([[600, 10002]])
    const stroke = calls.find((c) => c.fn === 'stroke')!
    expect(stroke.strokeStyle).toBe(withAlpha(VRVP_POC_GOLD, 0.9))
    expect(stroke.lineWidth).toBe(1.5)
    expect(ctx.lineWidth).toBe(1)
  })
})
