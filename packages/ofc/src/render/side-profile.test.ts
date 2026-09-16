// render/side-profile.test.ts —— Side profile（CERE-332）纯函数：宽度 % 钳位与像素换算、五种 profile type 的条长权重 / 归一条长 / 颜色、
// POC 金框 + VA（T6）淡底、行命中、tooltip（复用 T8 cell 模型 + Trades/Time 行）、painter 调用流水。

import { describe, expect, it } from 'vitest'
import { OFC_DEFAULT_OPTIONS } from '../options'
import { withAlpha } from '../paint'
import type { EngineTheme, FootprintLevel } from '../types'
import { VRVP_POC_GOLD } from '../volume-profile'
import {
  buildSideProfile,
  clampProfileWidthPct,
  drawSideProfile,
  drawSideProfileHover,
  layoutSideProfile,
  profileRowValue,
  PROFILE_BARS,
  PROFILE_TYPES,
  PROFILE_WIDTH_PCT_DEFAULT,
  PROFILE_WIDTH_PCT_MAX,
  PROFILE_WIDTH_PCT_MIN,
  SIDE_PROFILE_ALPHA,
  SIDE_PROFILE_HOVER_ALPHA,
  SIDE_PROFILE_LABELS,
  SIDE_PROFILE_PAD,
  SIDE_PROFILE_POC_ALPHA,
  SIDE_PROFILE_VA_ALPHA,
  sideProfileRowAt,
  sideProfileTooltip,
  sideProfileWidth,
  type ProfileType,
  type SideProfileColors,
  type SideProfileGeom,
} from './side-profile'

const COLORS: SideProfileColors = { buy: '#0FBF9F', sell: '#F23645', neutral: '#8A93A6', accent: '#e0b84c', text: '#9598a1' }

/** 故意乱序输入：POC 100.01（18），VA 70% = [100.01, 100.02] */
const LEVELS: FootprintLevel[] = [
  { price: 100.02, bidVolume: 15, askVolume: 2 },
  { price: 100.0, bidVolume: 0, askVolume: 4 },
  { price: 100.03, bidVolume: 1, askVolume: 1 },
  { price: 100.01, bidVolume: 9, askVolume: 9 },
]
const LEVELS_T: FootprintLevel[] = LEVELS.map((l, i) => ({ ...l, trades: 2 + i * 3, dwellMs: 500 * (i + 1) }))

/** 行顶：100.00 → 300，每 tick 上移 10px；行高 10 */
const GEOM: SideProfileGeom = { x0: 700, x1: 800, plotH: 400, cellTop: (p) => 300 - Math.round((p - 100) / 0.01) * 10, cellH: 10 }

const THEME: EngineTheme = {
  up: '#26a69a', down: '#ef5350', text: '#9598a1', grid: '#2a2e39', bg: '#0b0e13', accent: '#e0b84c',
  fpBuy: '#26a69a', fpSell: '#ef5350', fpNeutral: '#666666', fpGrid: '#333333', poc: '#ffc107', nakedPoc: '#ff9800', zeroLine: '#444444',
  fpText: '#f2f2f2', paneBg: '#121212', paneBorder: '#333333', labelText: '#B8BEC8', cvdZero: '#555555', pocMarker: '#E4B33D',
  sigAbs: '#ef5350', sigImbBuy: '#26a69a', sigImbSell: '#ef5350', sigDivBear: '#f44336', sigDivBull: '#4caf50', sigExh: '#2196f3', sigUa: '#ffc107', sigHvn: '#7c4dff',
  crosshair: '', wickUp: '', wickDown: '', borderUp: '', borderDown: '',
}

type Call = { fn: string; args: unknown[]; fillStyle: string; strokeStyle: string; textAlign: string; font: string }
function recorder() {
  const calls: Call[] = []
  const ctx = {
    fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0,
    fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, textAlign: ctx.textAlign, font: ctx.font }),
    strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, textAlign: ctx.textAlign, font: ctx.font }),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, textAlign: ctx.textAlign, font: ctx.font }),
    beginPath: () => {},
    moveTo: (...args: unknown[]) => calls.push({ fn: 'moveTo', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, textAlign: ctx.textAlign, font: ctx.font }),
    lineTo: (...args: unknown[]) => calls.push({ fn: 'lineTo', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, textAlign: ctx.textAlign, font: ctx.font }),
    stroke: () => {},
    setLineDash: (...args: unknown[]) => calls.push({ fn: 'setLineDash', args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, textAlign: ctx.textAlign, font: ctx.font }),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

describe('宽度 %：钳位 6–20、默认 12、像素 = round(绘图区宽 × %)', () => {
  it('常量与引擎默认一致；枚举集', () => {
    expect(PROFILE_WIDTH_PCT_DEFAULT).toBe(OFC_DEFAULT_OPTIONS.profileWidthPct)
    expect([PROFILE_WIDTH_PCT_MIN, PROFILE_WIDTH_PCT_MAX]).toEqual([6, 20])
    expect([...PROFILE_TYPES]).toEqual(['volume', 'delta', 'bidAsk', 'trades', 'time'])
    expect([...PROFILE_BARS]).toEqual(['latest', 'active'])
    expect(OFC_DEFAULT_OPTIONS.showProfile).toBe(false)
    expect(OFC_DEFAULT_OPTIONS.profileBar).toBe('latest')
    expect(OFC_DEFAULT_OPTIONS.profileType).toBe('volume')
  })
  it('clampProfileWidthPct', () => {
    expect(clampProfileWidthPct(undefined)).toBe(12)
    expect(clampProfileWidthPct(Number.NaN)).toBe(12)
    expect(clampProfileWidthPct(3)).toBe(6)
    expect(clampProfileWidthPct(25)).toBe(20)
    expect(clampProfileWidthPct(15)).toBe(15)
  })
  it('sideProfileWidth', () => {
    expect(sideProfileWidth(836, 12)).toBe(100)
    expect(sideProfileWidth(836, 6)).toBe(50)
    expect(sideProfileWidth(836, 100)).toBe(167) // 钳到 20%
    expect(sideProfileWidth(0, 12)).toBe(0)
    expect(sideProfileWidth(Number.NaN, 12)).toBe(0)
  })
})

describe('buildSideProfile：单 bar 行、POC、VA（T6）、独立缩放分母', () => {
  it('行按价格升序；POC = 给定 pocPrice；VA 70% 从 POC 向量大的一侧扩', () => {
    const sp = buildSideProfile(LEVELS, 100.01, { type: 'volume', valueAreaPct: 70 })
    expect(sp.rows.map((r) => r.price)).toEqual([100.0, 100.01, 100.02, 100.03])
    expect(sp.rows.map((r) => r.volume)).toEqual([4, 18, 17, 2])
    expect(sp.rows.map((r) => r.isPoc)).toEqual([false, true, false, false])
    expect(sp.rows.map((r) => r.isVa)).toEqual([false, true, true, false])
    expect(sp.pocPrice).toBe(100.01)
    expect(sp.val).toBe(100.01)
    expect(sp.vah).toBe(100.02)
    expect(sp.totalVolume).toBe(41)
    expect(sp.maxValue).toBe(18)
  })
  it('五种 type 的权重（profileRowValue）与 maxValue；POC / VA 恒按总量判定', () => {
    const lv = { bidVolume: 15, askVolume: 2, trades: 7, dwellMs: 1500 }
    expect(profileRowValue('volume', lv)).toBe(17)
    expect(profileRowValue('delta', lv)).toBe(13)
    expect(profileRowValue('bidAsk', lv)).toBe(17)
    expect(profileRowValue('trades', lv)).toBe(7)
    expect(profileRowValue('time', lv)).toBe(1500)
    expect(profileRowValue('trades', { bidVolume: 1, askVolume: 1 })).toBe(0)
    expect(profileRowValue('time', { bidVolume: 1, askVolume: 1 })).toBe(0)
    const max: Record<ProfileType, number> = { volume: 18, delta: 13, bidAsk: 18, trades: 11, time: 2000 }
    for (const type of PROFILE_TYPES) {
      const sp = buildSideProfile(LEVELS_T, 100.01, { type, valueAreaPct: 70 })
      expect(sp.type).toBe(type)
      expect(sp.maxValue).toBe(max[type])
      expect(sp.pocPrice).toBe(100.01)
      expect(sp.rows.map((r) => r.isVa)).toEqual([false, true, true, false])
    }
    // trades / time 缺数据 → 全 0 权重
    expect(buildSideProfile(LEVELS, 100.01, { type: 'trades', valueAreaPct: 70 }).maxValue).toBe(0)
    expect(buildSideProfile(LEVELS, 100.01, { type: 'time', valueAreaPct: 70 }).maxValue).toBe(0)
  })
  it('pocPrice 不在行里 → 取总量最大行；空档 / 无量档剔除；只有笔数的档保留', () => {
    expect(buildSideProfile(LEVELS, 999, { type: 'volume', valueAreaPct: 70 }).pocPrice).toBe(100.01)
    const empty = buildSideProfile([], 100, { type: 'volume', valueAreaPct: 70 })
    expect(empty.rows).toEqual([])
    expect(empty.maxValue).toBe(0)
    const sp = buildSideProfile(
      [
        { price: 1, bidVolume: 0, askVolume: 0 },
        { price: 2, bidVolume: 0, askVolume: 0, trades: 3 },
        { price: 3, bidVolume: 5, askVolume: 5 },
      ],
      3,
      { type: 'trades', valueAreaPct: 70 },
    )
    expect(sp.rows.map((r) => r.price)).toEqual([2, 3])
    expect(sp.maxValue).toBe(3)
  })
})

describe('layoutSideProfile：条贴轴向左、按 bar 自身最大值归一、五种 type 颜色、POC 金框、VA 淡底', () => {
  const build = (type: ProfileType, levels = LEVELS) => layoutSideProfile(buildSideProfile(levels, 100.01, { type, valueAreaPct: 70 }), GEOM, COLORS)
  const rowOf = (L: ReturnType<typeof build>, price: number) => L.rows.find((r) => r.price === price)!

  it('volume：单色（text），POC 行 alpha 0.55 + 金框，其余 0.4；条长 = value / max × (区宽 − 留白 − 1)', () => {
    const L = build('volume')
    expect(L.label).toBe('VOL')
    expect(L.cellH).toBe(10)
    const maxLen = 800 - 700 - SIDE_PROFILE_PAD - 1
    expect(maxLen).toBe(95)
    const poc = rowOf(L, 100.01)
    expect(poc).toMatchObject({ y: 290, h: 9, bw: 95, isPoc: true, isVa: true })
    expect(poc.segments).toEqual([{ x: 705, w: 95, color: withAlpha(COLORS.text, SIDE_PROFILE_POC_ALPHA) }])
    expect(L.poc).toEqual({ x: 705, y: 290, w: 95, h: 9 })
    expect(rowOf(L, 100.02)).toMatchObject({ bw: 90, segments: [{ x: 710, w: 90, color: withAlpha(COLORS.text, SIDE_PROFILE_ALPHA) }] })
    expect(rowOf(L, 100.03).bw).toBe(11)
    expect(rowOf(L, 100.0).bw).toBe(21)
    // VA 淡底：VAH 行顶 → VAL 行底
    expect(L.va).toEqual({ y: 280, h: 20 })
  })
  it('delta：按符号双色，长度按 |Δ| 归一；Δ=0 的行不画条（POC 行 Δ=0 → 无金框）', () => {
    const L = build('delta')
    expect(L.label).toBe('Δ')
    expect(rowOf(L, 100.02)).toMatchObject({ bw: 95, segments: [{ x: 705, w: 95, color: withAlpha(COLORS.sell, SIDE_PROFILE_ALPHA) }] })
    expect(rowOf(L, 100.0)).toMatchObject({ bw: 29, segments: [{ x: 771, w: 29, color: withAlpha(COLORS.buy, SIDE_PROFILE_ALPHA) }] })
    expect(rowOf(L, 100.01)).toMatchObject({ bw: 0, segments: [], isPoc: true })
    expect(rowOf(L, 100.03).segments).toEqual([])
    expect(L.poc).toBeNull()
  })
  it('bidAsk：一条内卖段在左（外侧）、买段在右（贴轴），各占 bid:ask 比例', () => {
    const L = build('bidAsk')
    expect(L.label).toBe('B×A')
    expect(rowOf(L, 100.02).segments).toEqual([
      { x: 710, w: 79, color: withAlpha(COLORS.sell, SIDE_PROFILE_ALPHA) },
      { x: 789, w: 11, color: withAlpha(COLORS.buy, SIDE_PROFILE_ALPHA) },
    ])
    expect(rowOf(L, 100.01).segments).toEqual([
      { x: 705, w: 48, color: withAlpha(COLORS.sell, SIDE_PROFILE_POC_ALPHA) },
      { x: 753, w: 47, color: withAlpha(COLORS.buy, SIDE_PROFILE_POC_ALPHA) },
    ])
    // 纯买档只有买段
    expect(rowOf(L, 100.0).segments).toEqual([{ x: 779, w: 21, color: withAlpha(COLORS.buy, SIDE_PROFILE_ALPHA) }])
    expect(L.poc).toEqual({ x: 705, y: 290, w: 95, h: 9 })
  })
  it('trades / time：单色 accent，按笔数 / 驻留 ms 归一；无数据时条长 0、无金框但 VA 仍在', () => {
    const Lt = build('trades', LEVELS_T)
    expect(Lt.label).toBe('TRD')
    // trades: 100.02→2, 100.00→5, 100.03→8, 100.01→11
    expect(rowOf(Lt, 100.01)).toMatchObject({ bw: 95, segments: [{ x: 705, w: 95, color: withAlpha(COLORS.accent, SIDE_PROFILE_POC_ALPHA) }] })
    expect(rowOf(Lt, 100.03)).toMatchObject({ bw: 69, segments: [{ x: 731, w: 69, color: withAlpha(COLORS.accent, SIDE_PROFILE_ALPHA) }] })
    expect(rowOf(Lt, 100.02).bw).toBe(17)
    const Lm = build('time', LEVELS_T)
    expect(Lm.label).toBe('TIME')
    // dwellMs: 100.02→500, 100.00→1000, 100.03→1500, 100.01→2000
    expect(rowOf(Lm, 100.01).bw).toBe(95)
    expect(rowOf(Lm, 100.03).bw).toBe(71)
    expect(rowOf(Lm, 100.0).bw).toBe(48)
    expect(rowOf(Lm, 100.02).bw).toBe(24)
    const none = build('trades')
    expect(none.rows.every((r) => r.bw === 0 && r.segments.length === 0)).toBe(true)
    expect(none.poc).toBeNull()
    expect(none.va).toEqual({ y: 280, h: 20 })
  })
  it('视口外的行剔除；VA 底带钳到视口；空 profile 只有角标', () => {
    const geom: SideProfileGeom = { ...GEOM, plotH: 295 }
    const L = layoutSideProfile(buildSideProfile(LEVELS, 100.01, { type: 'volume', valueAreaPct: 70 }), geom, COLORS)
    expect(L.rows.map((r) => r.price)).toEqual([100.01, 100.02, 100.03]) // 100.00 行顶 300 > plotH
    expect(L.va).toEqual({ y: 280, h: 15 })
    const empty = layoutSideProfile(buildSideProfile([], 0, { type: 'delta', valueAreaPct: 70 }), GEOM, COLORS)
    expect(empty).toMatchObject({ x0: 700, x1: 800, label: 'Δ', va: null, rows: [], poc: null })
    expect(SIDE_PROFILE_LABELS.volume).toBe('VOL')
  })
})

describe('行命中 + tooltip + painter', () => {
  const L = layoutSideProfile(buildSideProfile(LEVELS_T, 100.01, { type: 'bidAsk', valueAreaPct: 70 }), GEOM, COLORS)

  it('sideProfileRowAt：行区间 [y, y + cellH)', () => {
    expect(sideProfileRowAt(L, 295)!.price).toBe(100.01)
    expect(sideProfileRowAt(L, 299.9)!.price).toBe(100.01)
    expect(sideProfileRowAt(L, 300)!.price).toBe(100.0)
    expect(sideProfileRowAt(L, 270)!.price).toBe(100.03)
    expect(sideProfileRowAt(L, 350)).toBeNull()
    expect(sideProfileRowAt(L, 100)).toBeNull()
  })
  it('sideProfileTooltip：T8 cell 六行 + Trades/Time 行；无 trades/dwellMs 时只有六行', () => {
    const sp = buildSideProfile(LEVELS_T, 100.01, { type: 'bidAsk', valueAreaPct: 70 })
    const row = sp.rows.find((r) => r.price === 100.02)!
    const m = sideProfileTooltip(row, { barIdx: 3, tick: 0.01, volumeUnit: 'coin', colors: { buy: COLORS.buy, sell: COLORS.sell } })
    expect(m.title).toBe('Profile · Bar #3')
    expect(m.sections).toHaveLength(2)
    const texts = m.sections[0].map((r) => (r.kind === 'text' ? r.text : r.label))
    expect(texts[0]).toBe('Price level 100.02')
    expect(texts[1]).toBe('Bid volume 15.00')
    expect(texts[2]).toBe('Ask volume 2.00')
    expect(texts[5]).toBe('Aggressor side Sell')
    expect(m.sections[1]).toEqual([{ kind: 'text', text: 'Trades 2  Time 0.5s' }])
    const plain = buildSideProfile(LEVELS, 100.01, { type: 'volume', valueAreaPct: 70 })
    const m2 = sideProfileTooltip(plain.rows[0], { barIdx: 0, tick: 0.01, volumeUnit: 'usd', colors: { buy: COLORS.buy, sell: COLORS.sell } })
    expect(m2.sections).toHaveLength(1)
    expect(m2.sections[0]).toHaveLength(6)
  })
  it('drawSideProfile：分隔线 → VA 淡底 → 行条 → POC 金框 → 右上角角标', () => {
    const { ctx, calls: raw } = recorder()
    drawSideProfile(ctx, L, THEME)
    expect(raw[0]).toMatchObject({ fn: 'setLineDash', args: [[]] })
    const calls = raw.filter((c) => c.fn !== 'setLineDash')
    expect(calls[0]).toMatchObject({ fn: 'moveTo', args: [700.5, 0], strokeStyle: withAlpha(THEME.grid, 0.9) })
    expect(calls[1]).toMatchObject({ fn: 'lineTo', args: [700.5, 400] })
    expect(calls[2]).toMatchObject({ fn: 'fillRect', args: [701, 280, 99, 20], fillStyle: withAlpha(THEME.text, SIDE_PROFILE_VA_ALPHA) })
    const bars = calls.filter((c) => c.fn === 'fillRect').slice(1)
    expect(bars.length).toBe(L.rows.reduce((n, r) => n + r.segments.length, 0))
    const gold = calls.find((c) => c.fn === 'strokeRect')!
    expect(gold).toMatchObject({ args: [705.5, 290.5, 94, 8], strokeStyle: VRVP_POC_GOLD })
    const label = calls.find((c) => c.fn === 'fillText')!
    expect(label).toMatchObject({ args: ['B×A', 796, 4], textAlign: 'right', fillStyle: THEME.labelText })
  })
  it('drawSideProfileHover：行高亮 + 虚线横穿到轴 + 价格 pill + tooltip 停在 profile 左侧', () => {
    const { ctx, calls } = recorder()
    const row = sideProfileRowAt(L, 295)!
    const sp = buildSideProfile(LEVELS_T, 100.01, { type: 'bidAsk', valueAreaPct: 70 })
    const model = sideProfileTooltip(sp.rows[1], { barIdx: 3, tick: 0.01, volumeUnit: 'coin', colors: { buy: COLORS.buy, sell: COLORS.sell } })
    drawSideProfileHover(ctx, L, { hover: { x: 750, y: 295 }, row, model, price: 100.0123, tick: 0.01, t: THEME, colors: { buy: COLORS.buy, sell: COLORS.sell } })
    expect(calls[0]).toMatchObject({ fn: 'fillRect', args: [701, 290, 99, 9], fillStyle: withAlpha(THEME.text, SIDE_PROFILE_HOVER_ALPHA) })
    expect(calls[1]).toMatchObject({ fn: 'setLineDash', args: [[3, 3]] })
    expect(calls[2]).toMatchObject({ fn: 'moveTo', args: [0, 295.5] })
    expect(calls[3]).toMatchObject({ fn: 'lineTo', args: [800, 295.5] })
    const pill = calls.find((c) => c.fn === 'fillText' && c.args[0] === '100.01')!
    expect(pill.args).toEqual(['100.01', 805, 295])
    const title = calls.find((c) => c.fn === 'fillText' && c.args[0] === 'Profile · Bar #3')!
    expect(title.args[1]).toBe(700 - 260 - 8 + 8) // tooltip x = x0 − TOOLTIP_W − 8，标题再 + PAD
    expect(calls.some((c) => c.fn === 'fillText' && c.args[0] === 'Price level 100.01')).toBe(true)
  })
})
