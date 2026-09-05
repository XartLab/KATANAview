// chart-appearance.test.ts —— Chart Settings 外观项纯模块（CERE-341）：出厂默认与 OFC_DEFAULT_OPTIONS 一致、apply 校验
//（非法枚举忽略 / 数值钳区间 / 嵌套逐字段）、十字光标 dash 与色、Magnet 吸附、时区格式化、Session levels、蜡烛取色、
// 背景 / 竖网格 / 水印 / Session levels 的绘制流水。

import { describe, expect, it } from 'vitest'
import { OFC_DEFAULT_OPTIONS } from '../options'
import type { EngineTheme, FootprintBar } from '../types'
import type { MainView } from './layers'
import {
  applyChartAppearance,
  candleColorResolver,
  candleColorsOf,
  crosshairColor,
  crosshairDash,
  DEFAULT_CHART_APPEARANCE,
  drawChartBackground,
  drawSessionLevels,
  drawVerticalGrid,
  drawWatermark,
  formatBarTime,
  isValidTimeZone,
  lastPriceDash,
  magnetPrice,
  resolveChartAppearance,
  sessionLevelsOf,
  timeAxisStep,
  watermarkFontPx,
} from './chart-appearance'

const THEME: EngineTheme = {
  up: '#26a69a', down: '#ef5350', text: '#9598a1', grid: '#2a2e39', bg: '#0b0e13', accent: '#e0b84c',
  fpBuy: '#26a69a', fpSell: '#ef5350', fpNeutral: '#666666', fpGrid: '#333333', poc: '#ffc107', nakedPoc: '#ff9800', zeroLine: '#444444',
  fpText: '#f2f2f2', paneBg: '#121212', paneBorder: '#333333', labelText: '#B8BEC8', cvdZero: '#555555', pocMarker: '#E4B33D',
  sigAbs: '#ef5350', sigImbBuy: '#26a69a', sigImbSell: '#ef5350', sigDivBear: '#E4B33D', sigDivBull: '#E4B33D', sigExh: '#B388FF', sigUa: '#ffc107', sigHvn: '#7c4dff',
  crosshair: '', wickUp: '', wickDown: '', borderUp: '', borderDown: '',
}

const T0 = 1_700_000_000 // 2023-11-14 22:13:20 UTC

function bar(time: number, open: number, high: number, low: number, close: number, delta = 0): FootprintBar {
  return { time, open, high, low, close, levels: [], totalVolume: 0, delta, bidVolume: 0, askVolume: 0, pocPrice: close, pocVolume: 0 }
}

type Call = { fn: string; args: unknown[]; fillStyle: unknown; strokeStyle: string; font: string; globalAlpha: number; textAlign: string; lineWidth: number }
function recorder() {
  const calls: Call[] = []
  const state = { fillStyle: '' as unknown, strokeStyle: '', font: '', textAlign: '', textBaseline: '', globalAlpha: 1, lineWidth: 0 }
  const rec = (fn: string) => (...args: unknown[]) => {
    calls.push({ fn, args, ...state })
  }
  const ctx = {
    ...state,
    fillRect: rec('fillRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    setLineDash: rec('setLineDash'),
    createLinearGradient: (...args: unknown[]) => {
      const g = { kind: 'linear', args, stops: [] as unknown[] }
      calls.push({ fn: 'createLinearGradient', args, ...state })
      return { addColorStop: (o: number, c: string) => g.stops.push([o, c]), ...g }
    },
  }
  for (const k of Object.keys(state) as Array<keyof typeof state>) {
    Object.defineProperty(ctx, k, { get: () => state[k], set: (v) => ((state as Record<string, unknown>)[k] = v) })
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

function view(vis: FootprintBar[], over: Partial<MainView> = {}): MainView {
  const lo = 99
  const hi = 101
  const plotH = 400
  return { t: THEME, vis, lo, hi, plotW: 800, plotH, barW: 80, tick: 0.01, rawCellH: 2, y: (p) => plotH - ((p - lo) / (hi - lo)) * plotH, xAt: (i) => 800 - (vis.length - i) * 80, ...over }
}

describe('默认值 / 校验', () => {
  it('DEFAULT_CHART_APPEARANCE 与 OFC_DEFAULT_OPTIONS 同名字段一致（旧画法：横网格开 / 竖关 / dashed 1px / accent 4-3 / 11-11-10 / 水印关 / local）', () => {
    for (const k of Object.keys(DEFAULT_CHART_APPEARANCE) as Array<keyof typeof DEFAULT_CHART_APPEARANCE>) {
      expect(OFC_DEFAULT_OPTIONS[k], k).toEqual(DEFAULT_CHART_APPEARANCE[k])
    }
    expect(resolveChartAppearance({})).toEqual(DEFAULT_CHART_APPEARANCE)
    expect(resolveChartAppearance(OFC_DEFAULT_OPTIONS)).toEqual(DEFAULT_CHART_APPEARANCE)
  })

  it('apply：合法值接受、非法枚举 / NaN 忽略、数值钳区间、嵌套对象部分传入只改传入字段，不改原对象', () => {
    const cur = DEFAULT_CHART_APPEARANCE
    const next = applyChartAppearance(cur, {
      gridHVisible: false,
      gridVVisible: true,
      crosshairStyle: 'dotted',
      crosshairWidth: 9,
      crosshairMagnet: 'strong',
      lastPriceLine: { width: 2, gapLen: 40, color: 'direction' },
      fontSizes: { general: 13, axis: 3 },
      watermark: { enabled: true, text: 'BTCUSDT · 1m', opacity: 99 },
      sessionLevels: { high: true },
      candleColorMode: 'delta',
      bgGradient: { from: '#111111', to: '#222233' },
      timeZone: 'utc',
    })
    expect(next).toEqual({
      gridHVisible: false,
      gridVVisible: true,
      crosshairStyle: 'dotted',
      crosshairWidth: 3,
      crosshairMagnet: 'strong',
      lastPriceLine: { enabled: true, width: 2, dashLen: 4, gapLen: 20, color: 'direction' },
      fontSizes: { general: 13, legend: 11, axis: 7 },
      watermark: { enabled: true, text: 'BTCUSDT · 1m', opacity: 30, size: 100 },
      sessionLevels: { high: true, low: false, prevClose: false },
      candleColorMode: 'delta',
      bgGradient: { from: '#111111', to: '#222233' },
      timeZone: 'utc',
    })
    expect(cur).toEqual(DEFAULT_CHART_APPEARANCE)
    const bad = applyChartAppearance(next, {
      crosshairStyle: 'zigzag' as never,
      crosshairWidth: Number.NaN,
      crosshairMagnet: 'super' as never,
      lastPriceLine: { color: 'rainbow' as never, width: Number.POSITIVE_INFINITY },
      candleColorMode: 'volume' as never,
      bgGradient: { from: 'red', to: '#000000' },
      timeZone: 'Mars/Olympus',
      gridHVisible: 'yes' as never,
    })
    expect(bad).toEqual(next)
    expect(applyChartAppearance(next, { bgGradient: null }).bgGradient).toBeNull()
    expect(applyChartAppearance(next, { timeZone: 'Asia/Shanghai' }).timeZone).toBe('Asia/Shanghai')
  })
})

describe('十字光标 / 现价线', () => {
  it('dash：solid [] / dashed [3,3]（旧）/ dotted [1,2]；现价线 dash 或 gap 为 0 = 实线', () => {
    expect(crosshairDash('solid')).toEqual([])
    expect(crosshairDash('dashed')).toEqual([3, 3])
    expect(crosshairDash('dotted')).toEqual([1, 2])
    expect(lastPriceDash({ dashLen: 4, gapLen: 3 })).toEqual([4, 3])
    expect(lastPriceDash({ dashLen: 0, gapLen: 3 })).toEqual([])
    expect(lastPriceDash({ dashLen: 6, gapLen: 0 })).toEqual([])
  })

  it('颜色：theme.crosshair 空 → text alpha 0.55（旧行为）；非空原样', () => {
    expect(crosshairColor(THEME)).toBe('rgba(149, 152, 161, 0.55)')
    expect(crosshairColor({ ...THEME, crosshair: '#9598A1' })).toBe('#9598A1')
  })

  it('Magnet：off 原样；weak 吸到最近 tick；strong 吸到所在 bar 的 OHLC 最近者（无 bar 退回 weak）', () => {
    const b = bar(T0, 100.0, 100.08, 99.95, 100.05)
    expect(magnetPrice(100.0234, 0.01, 'off', b)).toBe(100.0234)
    expect(magnetPrice(100.0234, 0.01, 'weak', b)).toBeCloseTo(100.02, 9)
    expect(magnetPrice(100.0234, 0.01, 'strong', b)).toBe(100.0)
    expect(magnetPrice(100.07, 0.01, 'strong', b)).toBe(100.08)
    expect(magnetPrice(100.0234, 0.01, 'strong', undefined)).toBeCloseTo(100.02, 9)
    expect(magnetPrice(100.0234, 0, 'weak', b)).toBe(100.0234)
  })
})

describe('时间轴时区', () => {
  it('local = Date 本地时（旧行为）；utc = getUTC*；IANA 走 Intl（h23，不出现 24:xx）；非法名退回 local', () => {
    const d = new Date(T0 * 1000)
    const local = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    expect(formatBarTime(T0)).toBe(local)
    expect(formatBarTime(T0, 'local')).toBe(local)
    expect(formatBarTime(T0, 'utc')).toBe('22:13')
    expect(formatBarTime(T0, 'Asia/Shanghai')).toBe('06:13')
    expect(formatBarTime(T0, 'America/New_York')).toBe('17:13')
    expect(formatBarTime(T0 + 6400, 'utc')).toBe('00:00') // 22:13:20 + 1:46:40 = 跨日 00:00
    expect(formatBarTime(T0 + 6400, 'Etc/UTC')).toBe('00:00')
    expect(formatBarTime(T0, 'Mars/Olympus')).toBe(local)
    expect(isValidTimeZone('local')).toBe(true)
    expect(isValidTimeZone('utc')).toBe(true)
    expect(isValidTimeZone('Europe/London')).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
  })

  it('时间轴步长：≥ 64px 一格（barW 80 → 1，40 → 2，20 → 4）', () => {
    expect(timeAxisStep(80)).toBe(1)
    expect(timeAxisStep(40)).toBe(2)
    expect(timeAxisStep(20)).toBe(4)
  })
})

describe('Session levels', () => {
  const bars = [
    bar(T0 - 7200, 100.0, 100.5, 99.5, 100.2), // 上一 UTC 日（2023-11-14 20:13）… 同日！T0 = 22:13，−2h 仍是 14 日
    bar(T0, 100.2, 100.3, 100.1, 100.25),
    bar(T0 + 7200, 100.25, 100.9, 100.15, 100.6), // 15 日 00:13 → 新 session
    bar(T0 + 7260, 100.6, 100.7, 100.4, 100.45),
  ]
  it('最后一根所在 UTC 日的 SH / SL；PDC = 上一 session 最后一根收盘；开关只取所要的项', () => {
    expect(sessionLevelsOf(bars, { high: true, low: true, prevClose: true })).toEqual({ high: 100.9, low: 100.15, prevClose: 100.25 })
    expect(sessionLevelsOf(bars, { high: true, low: false, prevClose: false })).toEqual({ high: 100.9 })
    expect(sessionLevelsOf(bars, { high: false, low: false, prevClose: true })).toEqual({ prevClose: 100.25 })
    // 只有一个 session：无 PDC
    expect(sessionLevelsOf(bars.slice(2), { high: true, low: true, prevClose: true })).toEqual({ high: 100.9, low: 100.15 })
    expect(sessionLevelsOf([], { high: true, low: true, prevClose: true })).toEqual({})
  })

  it('绘制：SH up 色 / SL down 色 / PDC text 色，dash [6,4] alpha 0.7，右缘标签 `SH 100.90`；超出可见范围不画', () => {
    const { ctx, calls } = recorder()
    drawSessionLevels(ctx, view(bars, { lo: 100, hi: 101 }), { high: 100.9, low: 100.15, prevClose: 99.5 }, 9)
    const texts = calls.filter((c) => c.fn === 'fillText')
    expect(texts.map((c) => c.args[0])).toEqual(['SH 100.90', 'SL 100.15'])
    expect(texts.map((c) => c.fillStyle)).toEqual([THEME.up, THEME.down])
    expect(texts[0].font).toBe('9px ui-monospace, monospace')
    expect(texts[0].textAlign).toBe('right')
    expect(texts[0].args[1]).toBe(800 - 6)
    const strokes = calls.filter((c) => c.fn === 'stroke')
    expect(strokes.map((c) => c.strokeStyle)).toEqual(['rgba(38, 166, 154, 0.7)', 'rgba(239, 83, 80, 0.7)'])
    expect(calls.filter((c) => c.fn === 'setLineDash').map((c) => c.args[0])).toEqual([[6, 4], [], [6, 4], []])
  })
})

describe('蜡烛取色', () => {
  it('direction 按收盘方向；delta 按符号（0 → 中性）；wick / border 分调覆盖；无覆盖且 direction 时 resolver 为 null', () => {
    const upBar = bar(T0, 100, 101, 99, 100.5, -5)
    expect(candleColorsOf(upBar, 'direction', THEME)).toEqual({ wick: THEME.up, body: THEME.up })
    expect(candleColorsOf(upBar, 'delta', THEME)).toEqual({ wick: THEME.down, body: THEME.down })
    expect(candleColorsOf(bar(T0, 100, 101, 99, 100.5, 0), 'delta', THEME)).toEqual({ wick: THEME.fpNeutral, body: THEME.fpNeutral })
    const custom = { ...THEME, wickUp: '#111111', borderDown: '#222222' }
    expect(candleColorsOf(upBar, 'direction', custom)).toEqual({ wick: '#111111', body: THEME.up })
    expect(candleColorsOf(upBar, 'delta', custom)).toEqual({ wick: THEME.down, body: '#222222' })
    expect(candleColorResolver(THEME, 'direction')).toBeNull()
    expect(candleColorResolver(THEME, 'delta')).not.toBeNull()
    expect(candleColorResolver(custom, 'direction')).not.toBeNull()
  })
})

describe('背景 / 竖网格 / 水印', () => {
  it('纯色底 = fillStyle bg 一次 fillRect；渐变底 = createLinearGradient(0,0,0,h) + 两个 stop', () => {
    const a = recorder()
    drawChartBackground(a.ctx, 900, 500, '#111111', null)
    expect(a.calls).toHaveLength(1)
    expect(a.calls[0]).toMatchObject({ fn: 'fillRect', args: [0, 0, 900, 500], fillStyle: '#111111' })
    const b = recorder()
    drawChartBackground(b.ctx, 900, 500, '#111111', { from: '#0b0e13', to: '#1a1f2b' })
    expect(b.calls[0]).toMatchObject({ fn: 'createLinearGradient', args: [0, 0, 0, 500] })
    const fill = b.calls[1] as Call & { fillStyle: { stops: unknown[] } }
    expect(fill.fn).toBe('fillRect')
    expect(fill.fillStyle.stops).toEqual([[0, '#0b0e13'], [1, '#1a1f2b']])
  })

  it('竖网格：与时间轴同步长，过 bar 中心 + 0.5，贯穿主图，grid alpha 0.35', () => {
    const vis = [bar(T0, 100, 100, 100, 100), bar(T0 + 60, 100, 100, 100, 100), bar(T0 + 120, 100, 100, 100, 100)]
    const { ctx, calls } = recorder()
    drawVerticalGrid(ctx, view(vis, { barW: 40, xAt: (i) => 800 - (3 - i) * 40 }), '#2a2e39')
    const moves = calls.filter((c) => c.fn === 'moveTo')
    expect(moves.map((c) => c.args)).toEqual([[700.5, 0], [780.5, 0]])
    expect(calls.filter((c) => c.fn === 'lineTo').map((c) => c.args[1])).toEqual([400, 400])
    expect(calls.find((c) => c.fn === 'stroke')!.strokeStyle).toBe('rgba(42, 46, 57, 0.35)')
  })

  it('水印：主图中心粗体，globalAlpha = opacity%，画完复位 1；字号受高 25% / 宽 90% 约束再乘 size%；关或空文案不画', () => {
    const { ctx, calls } = recorder()
    drawWatermark(ctx, 800, 400, { enabled: true, text: 'BTCUSDT · 1m', opacity: 6, size: 100 }, '#9598a1')
    expect(calls).toHaveLength(1)
    const px = watermarkFontPx('BTCUSDT · 1m', 800, 400, 100)
    expect(px).toBe(Math.round(Math.min(100, 720 / (0.6 * 12))))
    expect(calls[0]).toMatchObject({ fn: 'fillText', args: ['BTCUSDT · 1m', 400, 200], font: `bold ${px}px system-ui, sans-serif`, globalAlpha: 0.06, fillStyle: '#9598a1', textAlign: 'center' })
    expect((ctx as unknown as { globalAlpha: number }).globalAlpha).toBe(1)
    expect(watermarkFontPx('BTCUSDT · 1m', 800, 400, 200)).toBe(px * 2)
    expect(watermarkFontPx('X', 800, 400, 50)).toBe(50) // 高约束 100 × 50%
    const off = recorder()
    drawWatermark(off.ctx, 800, 400, { enabled: false, text: 'X', opacity: 6, size: 100 }, '#fff')
    drawWatermark(off.ctx, 800, 400, { enabled: true, text: '', opacity: 6, size: 100 }, '#fff')
    expect(off.calls).toHaveLength(0)
  })
})
