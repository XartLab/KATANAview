// render/signal-labels.test.ts —— 六种信号标签画法（CERE-337 / signal-markers.md v2 §2）：每种标签文字出现且贴在触发位；独立开关；同行排开 / 上下叠放；绘制提交。
import { describe, expect, it } from 'vitest'
import type { Signal } from '../signals'
import {
  drawSignalMarks,
  layoutSignalLabels,
  mergeSignalMarkers,
  signalLabelWidth,
  signalMarkerKey,
  DEFAULT_SIGNAL_MARKERS,
  SIGNAL_DIV_TRI_R,
  SIGNAL_EXH_RING_R,
  SIGNAL_IMB_DOT_R,
  SIGNAL_LABEL_FONT,
  SIGNAL_LABEL_GAP,
  SIGNAL_SIDE_OFFSET,
  SIGNAL_STACK_GAP,
  SIGNAL_UA_DASH,
  type SignalLabelGeom,
  type SignalMark,
} from './signal-labels'

const TICK = 0.01
/** 行高 12（chip 11 + 1 行距）；价 100.00 的 chip 顶边 y = 200，每高一档少 12px */
const cellTop = (p: number) => 200 - Math.round((p - 100) / TICK) * 12
const GEOM: SignalLabelGeom = { chipX: 110, chipW: 60, rowPx: 11, cellTop, snap: (p) => p, topY: cellTop(100.05), bottomY: cellTop(100) + 11, footerBottom: cellTop(100) + 11 + 28 }
const COLORS = { buy: '#0FBF9F', sell: '#F23645', div: '#E4B33D', exh: '#B388FF', ua: '#ffc107', hvn: '#7c4dff' }
const T0 = 1_700_000_000
const sig = (s: Partial<Signal> & Pick<Signal, 'kind' | 'price'>): Signal => ({ barIdx: 0, barTime: T0, detail: '', ...s })
const texts = (marks: SignalMark[]) => marks.filter((m): m is Extract<SignalMark, { kind: 'text' }> => m.kind === 'text')
const cy = (p: number) => cellTop(p) + 11 / 2
const RIGHT = 110 + 60 + SIGNAL_SIDE_OFFSET
const LEFT = 110 - SIGNAL_SIDE_OFFSET

describe('layoutSignalLabels：每种标签的文字与符号', () => {
  it('ABS：极值端 chip 外 1px 描边（看跌卖色 / 看涨买色）+ ABS 在该行 chip 右侧', () => {
    const bear = layoutSignalLabels([sig({ kind: 'ABS', price: 100.05, side: 'bear', at: 'high' })], GEOM, COLORS)
    expect(bear).toEqual([
      { kind: 'outline', x: 109, y: cellTop(100.05) - 1, w: 62, h: 13, color: COLORS.sell },
      { kind: 'text', s: 'ABS', x: RIGHT, y: cy(100.05), align: 'left', color: COLORS.sell },
    ])
    const bull = layoutSignalLabels([sig({ kind: 'ABS', price: 100, side: 'bull', at: 'low' })], GEOM, COLORS)
    expect(bull[0]).toMatchObject({ kind: 'outline', y: cellTop(100) - 1, color: COLORS.buy })
    expect(texts(bull)[0]).toMatchObject({ s: 'ABS', y: cy(100), color: COLORS.buy })
  })

  it('IMB：区间中心 4px 圆点 + IMB；买在 chip 右缘、卖在左缘（右对齐）', () => {
    const buy = layoutSignalLabels([sig({ kind: 'IMB', price: 100.025, priceLo: 100.01, priceHi: 100.04, side: 'buy' })], GEOM, COLORS)
    const mid = (cellTop(100.04) + cellTop(100.01) + 11) / 2
    expect(buy).toEqual([
      { kind: 'dot', x: RIGHT + SIGNAL_IMB_DOT_R, y: mid, r: SIGNAL_IMB_DOT_R, color: COLORS.buy },
      { kind: 'text', s: 'IMB', x: RIGHT + SIGNAL_IMB_DOT_R * 2 + SIGNAL_LABEL_GAP, y: mid, align: 'left', color: COLORS.buy },
    ])
    const sell = layoutSignalLabels([sig({ kind: 'IMB', price: 100.025, priceLo: 100.01, priceHi: 100.04, side: 'sell' })], GEOM, COLORS)
    expect(sell).toEqual([
      { kind: 'dot', x: LEFT - SIGNAL_IMB_DOT_R, y: mid, r: SIGNAL_IMB_DOT_R, color: COLORS.sell },
      { kind: 'text', s: 'IMB', x: LEFT - SIGNAL_IMB_DOT_R * 2 - SIGNAL_LABEL_GAP, y: mid, align: 'right', color: COLORS.sell },
    ])
  })

  it('DIV：bar 底（footer 之下）金色实心三角 ▲ 看涨 / ▼ 看跌 + DIV 在三角下，居中于 chip 列', () => {
    const cx = 140
    const bear = layoutSignalLabels([sig({ kind: 'DIV', price: 100.05, side: 'bear', at: 'high' })], GEOM, COLORS)
    const ty = GEOM.footerBottom + SIGNAL_STACK_GAP + SIGNAL_DIV_TRI_R
    expect(bear[0]).toEqual({ kind: 'triangle', x: cx, y: ty, up: false, r: SIGNAL_DIV_TRI_R, color: COLORS.div })
    expect(bear[1]).toMatchObject({ kind: 'text', s: 'DIV', x: cx, align: 'center', color: COLORS.div })
    expect((bear[1] as { y: number }).y).toBeGreaterThan(ty + SIGNAL_DIV_TRI_R)
    const bull = layoutSignalLabels([sig({ kind: 'DIV', price: 100, side: 'bull', at: 'low' })], GEOM, COLORS)
    expect(bull[0]).toMatchObject({ kind: 'triangle', up: true })
    // 无 footer：直接贴在最低 chip 之下
    const noFooter = layoutSignalLabels([sig({ kind: 'DIV', price: 100, side: 'bull', at: 'low' })], { ...GEOM, footerBottom: GEOM.bottomY }, COLORS)
    expect((noFooter[0] as { y: number }).y).toBe(GEOM.bottomY + SIGNAL_STACK_GAP + SIGNAL_DIV_TRI_R)
  })

  it('EXH：看跌在 bar 顶、看涨在 bar 底（footer 之下）一个 6px 紫色圆环 + EXH', () => {
    const cx = 140
    const bear = layoutSignalLabels([sig({ kind: 'EXH', price: 100.05, side: 'bear', at: 'high' })], GEOM, COLORS)
    const ry = GEOM.topY - SIGNAL_STACK_GAP - SIGNAL_EXH_RING_R
    expect(bear[0]).toEqual({ kind: 'ring', x: cx, y: ry, r: SIGNAL_EXH_RING_R, color: COLORS.exh })
    expect(bear[1]).toMatchObject({ kind: 'text', s: 'EXH', x: cx, align: 'center', color: COLORS.exh })
    expect((bear[1] as { y: number }).y).toBeLessThan(ry - SIGNAL_EXH_RING_R)
    const bull = layoutSignalLabels([sig({ kind: 'EXH', price: 100, side: 'bull', at: 'low' })], GEOM, COLORS)
    expect(bull[0]).toEqual({ kind: 'ring', x: cx, y: GEOM.footerBottom + SIGNAL_STACK_GAP + SIGNAL_EXH_RING_R, r: SIGNAL_EXH_RING_R, color: COLORS.exh })
    expect((bull[1] as { y: number }).y).toBeGreaterThan(GEOM.footerBottom)
  })

  it('UA：极值档 chip 右侧短横 + UA；HVN：POC 行右侧 HVN 文字（无色块）', () => {
    const ua = layoutSignalLabels([sig({ kind: 'UA', price: 100.05, at: 'high' })], GEOM, COLORS)
    expect(ua).toEqual([
      { kind: 'dash', x1: RIGHT, x2: RIGHT + SIGNAL_UA_DASH, y: cy(100.05), color: COLORS.ua },
      { kind: 'text', s: 'UA', x: RIGHT + SIGNAL_UA_DASH + SIGNAL_LABEL_GAP, y: cy(100.05), align: 'left', color: COLORS.ua },
    ])
    const hvn = layoutSignalLabels([sig({ kind: 'HVN', price: 100.02 })], GEOM, COLORS)
    expect(hvn).toEqual([{ kind: 'text', s: 'HVN', x: RIGHT, y: cy(100.02), align: 'left', color: COLORS.hvn }])
  })

  it('CS 命中不在这里画；空信号 → 空', () => {
    expect(layoutSignalLabels([sig({ kind: 'CS', price: 100.02 })], GEOM, COLORS)).toEqual([])
    expect(layoutSignalLabels([], GEOM, COLORS)).toEqual([])
  })
})

describe('排布与开关', () => {
  it('同一行右侧多枚标签按出现顺序向右排开（UA 后面的 ABS 让开短横 + UA 宽度）；bar 底多枚向下叠', () => {
    const marks = layoutSignalLabels(
      [sig({ kind: 'UA', price: 100.05, at: 'high' }), sig({ kind: 'ABS', price: 100.05, side: 'bear', at: 'high' }), sig({ kind: 'HVN', price: 100.05 })],
      GEOM,
      COLORS,
    )
    const t = texts(marks)
    expect(t.map((m) => m.s)).toEqual(['UA', 'ABS', 'HVN'])
    const uaW = SIGNAL_UA_DASH + SIGNAL_LABEL_GAP + signalLabelWidth('UA')
    expect(t[1].x).toBeCloseTo(RIGHT + uaW + SIGNAL_LABEL_GAP, 6)
    expect(t[2].x).toBeCloseTo(t[1].x + signalLabelWidth('ABS') + SIGNAL_LABEL_GAP, 6)
    const stacked = layoutSignalLabels([sig({ kind: 'EXH', price: 100, side: 'bull', at: 'low' }), sig({ kind: 'DIV', price: 100, side: 'bull', at: 'low' })], GEOM, COLORS)
    const ring = stacked[0] as { y: number }
    const tri = stacked[2] as { y: number }
    expect(tri.y - SIGNAL_DIV_TRI_R).toBeGreaterThan((stacked[1] as { y: number }).y) // 三角在 EXH 文字之下
    expect(ring.y).toBeLessThan(tri.y)
  })

  it('每种独立开关：关掉的种类不画，其余照画；signalMarkerKey / mergeSignalMarkers', () => {
    const all = [
      sig({ kind: 'ABS', price: 100.05, side: 'bear', at: 'high' }),
      sig({ kind: 'IMB', price: 100.02, priceLo: 100.01, priceHi: 100.03, side: 'buy' }),
      sig({ kind: 'DIV', price: 100.05, side: 'bear', at: 'high' }),
      sig({ kind: 'EXH', price: 100.05, side: 'bear', at: 'high' }),
      sig({ kind: 'UA', price: 100.05, at: 'high' }),
      sig({ kind: 'HVN', price: 100.02 }),
    ]
    expect(texts(layoutSignalLabels(all, GEOM, COLORS, DEFAULT_SIGNAL_MARKERS)).map((m) => m.s)).toEqual(['ABS', 'IMB', 'DIV', 'EXH', 'UA', 'HVN'])
    const off = mergeSignalMarkers(DEFAULT_SIGNAL_MARKERS, { abs: false, div: false, ua: false })
    expect(texts(layoutSignalLabels(all, GEOM, COLORS, off)).map((m) => m.s)).toEqual(['IMB', 'EXH', 'HVN'])
    const none = mergeSignalMarkers(DEFAULT_SIGNAL_MARKERS, { abs: false, imb: false, div: false, exh: false, ua: false, hvn: false })
    expect(layoutSignalLabels(all, GEOM, COLORS, none)).toEqual([])
    expect(mergeSignalMarkers(DEFAULT_SIGNAL_MARKERS, { abs: 'no' as unknown as boolean })).toEqual(DEFAULT_SIGNAL_MARKERS)
    expect(mergeSignalMarkers(DEFAULT_SIGNAL_MARKERS, undefined)).toEqual(DEFAULT_SIGNAL_MARKERS)
    expect(['ABS', 'IMB', 'DIV', 'EXH', 'UA', 'HVN', 'CS'].map((k) => signalMarkerKey(k as Signal['kind']))).toEqual(['abs', 'imb', 'div', 'exh', 'ua', 'hvn', null])
  })
})

describe('drawSignalMarks', () => {
  it('文字 9px 等宽 middle 基线；描边 +0.5 对齐；圆点 fill / 圆环 stroke / 三角三点 / 短横整像素', () => {
    const calls: Array<Record<string, unknown>> = []
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      lineWidth: 0,
      fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, font: ctx.font, align: ctx.textAlign, baseline: ctx.textBaseline }),
      strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, strokeStyle: ctx.strokeStyle, lw: ctx.lineWidth }),
      beginPath: () => calls.push({ fn: 'beginPath' }),
      arc: (...args: unknown[]) => calls.push({ fn: 'arc', args }),
      fill: () => calls.push({ fn: 'fill', fillStyle: ctx.fillStyle }),
      stroke: () => calls.push({ fn: 'stroke', strokeStyle: ctx.strokeStyle }),
      moveTo: (...args: unknown[]) => calls.push({ fn: 'moveTo', args }),
      lineTo: (...args: unknown[]) => calls.push({ fn: 'lineTo', args }),
      closePath: () => calls.push({ fn: 'closePath' }),
    }
    const c = ctx as unknown as CanvasRenderingContext2D
    drawSignalMarks(c, [])
    expect(calls).toEqual([])
    drawSignalMarks(c, [
      { kind: 'text', s: 'ABS', x: 178, y: 145.5, align: 'left', color: '#F23645' },
      { kind: 'outline', x: 109, y: 139, w: 62, h: 13, color: '#F23645' },
      { kind: 'dot', x: 180, y: 150, r: 2, color: '#0FBF9F' },
      { kind: 'ring', x: 140, y: 120, r: 3, color: '#B388FF' },
      { kind: 'triangle', x: 140, y: 260, up: true, r: 4, color: '#E4B33D' },
      { kind: 'dash', x1: 178, x2: 184, y: 145.5, color: '#ffc107' },
    ])
    expect(calls[0]).toEqual({ fn: 'fillText', args: ['ABS', 178, 145.5], fillStyle: '#F23645', font: SIGNAL_LABEL_FONT, align: 'left', baseline: 'middle' })
    expect(calls[1]).toEqual({ fn: 'strokeRect', args: [109.5, 139.5, 61, 12], strokeStyle: '#F23645', lw: 1 })
    expect(calls.slice(2, 5)).toEqual([{ fn: 'beginPath' }, { fn: 'arc', args: [180, 150, 2, 0, Math.PI * 2] }, { fn: 'fill', fillStyle: '#0FBF9F' }])
    expect(calls.slice(5, 8)).toEqual([{ fn: 'beginPath' }, { fn: 'arc', args: [140, 120, 3, 0, Math.PI * 2] }, { fn: 'stroke', strokeStyle: '#B388FF' }])
    expect(calls.slice(8, 14)).toEqual([
      { fn: 'beginPath' },
      { fn: 'moveTo', args: [140, 256] },
      { fn: 'lineTo', args: [136, 264] },
      { fn: 'lineTo', args: [144, 264] },
      { fn: 'closePath' },
      { fn: 'fill', fillStyle: '#E4B33D' },
    ])
    expect(calls.slice(14)).toEqual([{ fn: 'beginPath' }, { fn: 'moveTo', args: [178, 146.5] }, { fn: 'lineTo', args: [184, 146.5] }, { fn: 'stroke', strokeStyle: '#ffc107' }])
  })
})
