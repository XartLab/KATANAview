// render/footprint-layout.test.ts —— layoutFootprintBar / lodOf 纯函数直测（CERE-327）。
// 与 engine.footprint.test.ts 的区别：这里不经 canvas 替身，直接断言 fills/outlines/texts 的几何与文案。

import { describe, expect, it } from 'vitest'
import { FOOTPRINT_PALETTES } from '../options'
import { withAlpha } from '../paint'
import { FOOTPRINT_FONT_FAMILY, layoutFootprintBar, lodOf, type FootprintBarGeom, type FootprintLayoutOpts } from './footprint-layout'

const TICK = 0.01
/** 三档：POC 100.01（12|18），其余 4|6、7|3；open 100.02 → close 100.00 */
const LEVELS = [
  { price: 100.02, bidVolume: 4, askVolume: 6 },
  { price: 100.01, bidVolume: 12, askVolume: 18 },
  { price: 100.0, bidVolume: 7, askVolume: 3 },
]
const BAR = { levels: LEVELS, pocPrice: 100.01, open: 100.02, close: 100.0 }

// 行高 24，档 100.00 顶边 y=200，每档向上 24
const geom: FootprintBarGeom = {
  x: 756,
  barW: 80,
  chipW: 60,
  chipMin: 14,
  rowPx: 23,
  cellH: 24,
  tick: TICK,
  cellTop: (p) => 200 - Math.round((p - 100) / TICK) * 24,
  snap: (p) => p,
}
const CX = 796
const CHIP_X = 766

function opts(over: Partial<FootprintLayoutOpts> = {}): FootprintLayoutOpts {
  return {
    shape: 'advanced',
    mode: 'bidAsk',
    lod: 'labels',
    palette: FOOTPRINT_PALETTES.default,
    intensity: 1,
    fontPx: 11,
    fontFamily: FOOTPRINT_FONT_FAMILY,
    volumeUnit: 'usd',
    volumeColoring: 'mono',
    showFooter: true,
    showNakedPoc: false,
    globalMaxTotal: 30,
    colors: { pocMarker: '#E4B33D', nakedPoc: '#ff9800', fpText: '#f2f2f2', labelText: '#B8BEC8', up: '#26a69a', down: '#ef5350' },
    withAlpha,
    ...over,
  }
}

describe('lodOf', () => {
  it('barW < blocksMin → candles；< labelsMin 或行高不够 → blocks；否则 labels', () => {
    expect(lodOf(20, 23, 11, 64, 24)).toBe('candles')
    expect(lodOf(40, 23, 11, 64, 24)).toBe('blocks')
    expect(lodOf(80, 12, 11, 64, 24)).toBe('blocks')
    expect(lodOf(80, 13, 11, 64, 24)).toBe('labels')
  })
})

describe('layoutFootprintBar · advanced bidAsk', () => {
  const out = layoutFootprintBar(BAR, geom, opts())
  it('卖条以 cx 为右缘、买条以 cx 为左缘，宽随本 bar 最大单边量（ask 18）归一，最小 chipMin/2', () => {
    const sells = out.fills.filter((f) => f.side === 0)
    const buys = out.fills.filter((f) => f.side === 1)
    expect(sells).toHaveLength(3)
    expect(buys).toHaveLength(3)
    for (const s of sells) expect(s.x + s.w).toBeCloseTo(CX)
    for (const b of buys) expect(b.x).toBeCloseTo(CX)
    expect(Math.max(...buys.map((b) => b.w))).toBeCloseTo(30)
    expect(Math.max(...sells.map((s) => s.w))).toBeCloseTo(20)
    expect(Math.min(...buys.map((b) => b.w))).toBeCloseTo(7)
  })
  it('POC 行金框 + 实体外框（收阴 → down 色 0.9）', () => {
    const poc = out.outlines.filter((o) => o.color === '#E4B33D')
    expect(poc).toHaveLength(1)
    expect(poc[0]).toMatchObject({ x: CX - 30, w: 60, h: 23, width: 1 })
    const body = out.outlines.find((o) => o.color === withAlpha('#ef5350', 0.9))
    expect(body).toMatchObject({ x: CHIP_X - 1, w: 62 })
    // open 100.02 顶边 152 → close 100.00 底边 224：高 = 224 − 152 − 1
    expect(body!.y).toBe(152)
    expect(body!.h).toBe(71)
  })
  it('数字：bid 右对齐 cx−3、ask 左对齐 cx+3、白色 11px；footer V/D 两行在最低 chip 下', () => {
    const bid = out.texts.find((t) => t.s === '1.2K')
    const ask = out.texts.find((t) => t.s === '1.8K')
    expect(bid).toMatchObject({ align: 'right', x: CX - 3, color: '#f2f2f2', font: `11px ${FOOTPRINT_FONT_FAMILY}` })
    expect(ask).toMatchObject({ align: 'left', x: CX + 3 })
    expect(out.lowestBottom).toBe(223)
    const v = out.texts.find((t) => t.s === 'V: 5.0K')
    const d = out.texts.find((t) => t.s === 'D: +400')
    expect(v).toMatchObject({ x: CX, y: 223 + 6 + 5, color: '#B8BEC8', font: `10px ${FOOTPRINT_FONT_FAMILY}` })
    expect(d).toMatchObject({ y: 223 + 6 + 17, color: FOOTPRINT_PALETTES.default.buy })
  })
})

describe('layoutFootprintBar · basic', () => {
  it('bidAsk：两个等宽半格，alpha = 0.18 + 0.72 × 单边归一；数字各自居中；POC 金框包整 chip；无实体外框', () => {
    const out = layoutFootprintBar(BAR, geom, opts({ shape: 'basic' }))
    const sells = out.fills.filter((f) => f.side === 0)
    const buys = out.fills.filter((f) => f.side === 1)
    expect(sells.every((f) => f.x === CHIP_X && f.w === 30)).toBe(true)
    expect(buys.every((f) => f.x === CHIP_X + 30 && f.w === 30)).toBe(true)
    expect(Math.max(...buys.map((f) => f.alpha))).toBeCloseTo(0.9)
    expect(Math.max(...sells.map((f) => f.alpha))).toBeCloseTo(0.18 + 0.72 * (12 / 18))
    expect(out.texts.find((t) => t.s === '1.2K')).toMatchObject({ align: 'center', x: CHIP_X + 15 })
    expect(out.outlines.find((o) => o.color === '#E4B33D')).toMatchObject({ x: CHIP_X, w: 60 })
    expect(out.outlines.some((o) => o.color === withAlpha('#ef5350', 0.9))).toBe(false)
  })
  it('intensity 1.5 把 alpha 乘 1.5 钳到 1；0.5 钳到 ≥ 0.12', () => {
    const hi = layoutFootprintBar(BAR, geom, opts({ shape: 'basic', intensity: 1.5 }))
    expect(Math.max(...hi.fills.map((f) => f.alpha))).toBe(1)
    const lo = layoutFootprintBar(BAR, geom, opts({ shape: 'basic', intensity: 0.5 }))
    expect(Math.min(...lo.fills.map((f) => f.alpha))).toBeGreaterThanOrEqual(0.12)
  })
})

describe('layoutFootprintBar · delta / volume', () => {
  it('delta（advanced）：单条居中，宽 = 14 + |Δ|/max|Δ| × 46；符号取色；文字带符号', () => {
    const out = layoutFootprintBar(BAR, geom, opts({ mode: 'delta' }))
    const pos = out.fills.filter((f) => f.side === 1)
    const neg = out.fills.filter((f) => f.side === 0)
    expect(pos).toHaveLength(2)
    expect(neg).toHaveLength(1)
    expect(Math.max(...pos.map((f) => f.w))).toBeCloseTo(60)
    expect(neg[0].w).toBeCloseTo(14 + (4 / 6) * 46)
    for (const f of [...pos, ...neg]) expect(f.x + f.w / 2).toBeCloseTo(CX)
    expect(out.texts.some((t) => t.s === '+600' && t.align === 'center')).toBe(true)
    expect(out.texts.some((t) => t.s === '-400')).toBe(true)
  })
  it('volume Mono：全部中性 side 2；Delta-tinted：按符号', () => {
    const mono = layoutFootprintBar(BAR, geom, opts({ mode: 'volume' }))
    expect(mono.fills.every((f) => f.side === 2)).toBe(true)
    expect(mono.texts.some((t) => t.s === '3.0K')).toBe(true)
    const tinted = layoutFootprintBar(BAR, geom, opts({ mode: 'volume', volumeColoring: 'deltaTinted' }))
    expect(tinted.fills.filter((f) => f.side === 1)).toHaveLength(2)
    expect(tinted.fills.filter((f) => f.side === 0)).toHaveLength(1)
  })
  it('coin 单位：两位小数；blocks LOD 无文本；showFooter=false 无 V/D', () => {
    const coin = layoutFootprintBar(BAR, { ...geom, chipW: 90 }, opts({ volumeUnit: 'coin' }))
    expect(coin.texts.some((t) => t.s === '12.00')).toBe(true)
    expect(coin.texts.some((t) => t.s === 'V: 50.00')).toBe(true)
    const blocks = layoutFootprintBar(BAR, geom, opts({ lod: 'blocks' }))
    expect(blocks.texts).toHaveLength(0)
    expect(blocks.fills.length).toBeGreaterThan(0)
    const noFooter = layoutFootprintBar(BAR, geom, opts({ showFooter: false }))
    expect(noFooter.texts.some((t) => t.s.startsWith('V:'))).toBe(false)
  })
  it('Naked POC：开启时 POC chip 外 2px（naked）/ 1px（filled）橙框', () => {
    const naked = layoutFootprintBar({ ...BAR, npoc: { status: 'naked' } }, geom, opts({ showNakedPoc: true }))
    expect(naked.outlines.find((o) => o.color === '#ff9800')).toMatchObject({ width: 2, x: CHIP_X - 1, w: 62 })
    const filled = layoutFootprintBar({ ...BAR, npoc: { status: 'filled', filledAt: 1 } }, geom, opts({ showNakedPoc: true }))
    expect(filled.outlines.find((o) => o.color === '#ff9800')).toMatchObject({ width: 1 })
    const off = layoutFootprintBar({ ...BAR, npoc: { status: 'naked' } }, geom, opts({ showNakedPoc: false }))
    expect(off.outlines.some((o) => o.color === '#ff9800')).toBe(false)
  })
  it('空档位 → 三组皆空，lowestBottom = -Infinity', () => {
    const out = layoutFootprintBar({ ...BAR, levels: [] }, geom, opts())
    expect(out.fills).toHaveLength(0)
    expect(out.texts).toHaveLength(0)
    expect(out.lowestBottom).toBe(-Infinity)
  })
})
