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

describe('layoutFootprintBar · POC Marker 四态 + bar 级 Value Area（CERE-331）', () => {
  const GLOW = withAlpha('#E4B33D', 0.35)
  const gold = (o: { color: string }) => o.color === '#E4B33D'
  it('off：只剩 S1 的 1px 金框，无 glow / ticks；缺省（不传）= both', () => {
    const off = layoutFootprintBar(BAR, geom, opts({ pocMarker: 'off' }))
    expect(off.outlines.filter(gold)).toHaveLength(1)
    expect(off.outlines.some((o) => o.color === GLOW)).toBe(false)
    expect(off.lines).toEqual([])
    expect(off.marks).toEqual([])
    const dflt = layoutFootprintBar(BAR, geom, opts())
    expect(dflt.outlines.some((o) => o.color === GLOW)).toBe(true)
    expect(dflt.lines).toHaveLength(2)
  })
  it('glow：金框之前多一圈 lineWidth 4、alpha 0.35 的同色描边，外扩 2.5px 包住 POC chip', () => {
    const out = layoutFootprintBar(BAR, geom, opts({ pocMarker: 'glow' }))
    const gi = out.outlines.findIndex((o) => o.color === GLOW)
    const fi = out.outlines.findIndex(gold)
    expect(gi).toBeGreaterThanOrEqual(0)
    expect(gi).toBeLessThan(fi)
    expect(out.outlines[gi]).toEqual({ x: CHIP_X - 2.5, y: 176 - 2.5, w: 65, h: 28, color: GLOW, width: 4 })
    expect(out.lines).toEqual([])
  })
  it('ticks：POC 行中心左右各 6px、2px 粗金色线段，无 glow；blocks LOD 下不画', () => {
    const out = layoutFootprintBar(BAR, geom, opts({ pocMarker: 'ticks' }))
    expect(out.outlines.some((o) => o.color === GLOW)).toBe(false)
    expect(out.lines).toEqual([
      { x1: CHIP_X - 7, y1: 188, x2: CHIP_X - 1, y2: 188, color: '#E4B33D', width: 2 },
      { x1: CHIP_X + 60 + 1, y1: 188, x2: CHIP_X + 60 + 7, y2: 188, color: '#E4B33D', width: 2 },
    ])
    expect(layoutFootprintBar(BAR, geom, opts({ pocMarker: 'ticks', lod: 'blocks' })).lines).toEqual([])
  })
  it('both：glow + ticks；delta 模式的 POC chip 变宽时 glow / ticks 跟随实际 chip 宽', () => {
    const both = layoutFootprintBar(BAR, geom, opts({ pocMarker: 'both' }))
    expect(both.outlines.filter((o) => o.color === GLOW)).toHaveLength(1)
    expect(both.lines).toHaveLength(2)
    // delta：POC 行 |Δ| = 6 = max → 宽 60（满宽）；非 POC 行不带 marker
    const delta = layoutFootprintBar(BAR, geom, opts({ pocMarker: 'both', mode: 'delta' }))
    expect(delta.outlines.filter((o) => o.color === GLOW)).toHaveLength(1)
    expect(delta.lines).toHaveLength(2)
    const narrow = layoutFootprintBar({ ...BAR, levels: [...LEVELS, { price: 100.03, bidVolume: 0, askVolume: 40 }] }, geom, opts({ pocMarker: 'both', mode: 'delta' }))
    // 现在 max|Δ| = 40（非 POC 行），POC 行宽 = 14 + 6/40 × 46 = 20.9
    const g = narrow.outlines.find((o) => o.color === GLOW)!
    expect(g.w).toBeCloseTo(20.9 + 5)
    expect(narrow.lines[0].x2).toBeCloseTo(CX - 20.9 / 2 - 1)
  })
  it('showValueArea：三档 bar 70% → VA = [100.01, 100.02]，VAH 行 / VAL 行左缘 3px 标记 + 细轨；关时无标记', () => {
    const out = layoutFootprintBar(BAR, geom, opts({ pocMarker: 'off', showValueArea: true, valueAreaPct: 70 }))
    // VAH 100.02 顶边 152，VAL 100.01 顶边 176（行高 23）
    expect(out.marks).toEqual([
      { x: CHIP_X - 4, y: 152, w: 3, h: 23, color: withAlpha('#E4B33D', 0.85) },
      { x: CHIP_X - 4, y: 175, w: 3, h: 1, color: withAlpha('#E4B33D', 0.3) },
      { x: CHIP_X - 4, y: 176, w: 3, h: 23, color: withAlpha('#E4B33D', 0.85) },
    ])
    expect(layoutFootprintBar(BAR, geom, opts({ showValueArea: true, valueAreaPct: 1 })).marks).toHaveLength(1)
    expect(layoutFootprintBar(BAR, geom, opts({ showValueArea: false })).marks).toEqual([])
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

describe('layoutFootprintBar · ATAS 四种簇（CERE-329）', () => {
  it('deltaCentered（advanced）：零线在 cx，正 Δ 向右 / 负 Δ 向左，宽 = max(chipMin/2, |Δ|/max|Δ| × chipW/2)；POC 金框包整 chip', () => {
    const out = layoutFootprintBar(BAR, geom, opts({ mode: 'deltaCentered' }))
    const pos = out.fills.filter((f) => f.side === 1)
    const neg = out.fills.filter((f) => f.side === 0)
    expect(pos).toHaveLength(2)
    expect(neg).toHaveLength(1)
    for (const f of pos) expect(f.x).toBeCloseTo(CX)
    expect(Math.max(...pos.map((f) => f.w))).toBeCloseTo(30) // POC Δ +6 = max
    expect(Math.min(...pos.map((f) => f.w))).toBeCloseTo(10) // Δ +2 → 1/3 × 30
    expect(neg[0].x + neg[0].w).toBeCloseTo(CX)
    expect(neg[0].w).toBeCloseTo(20) // Δ −4 → 2/3 × 30
    expect(out.outlines.find((o) => o.color === '#E4B33D')).toMatchObject({ x: CX - 30, w: 60 })
    expect(out.texts.some((t) => t.s === '+600' && t.align === 'center' && t.x === CX)).toBe(true)
    expect(out.texts.some((t) => t.s === '-400')).toBe(true)
  })
  it('deltaCentered（basic）：同向同宽，alpha 走 basicAlpha(总量归一)；Δ = 0 的档不画条', () => {
    const zero = { ...BAR, levels: [...LEVELS, { price: 99.99, bidVolume: 5, askVolume: 5 }] }
    const out = layoutFootprintBar(zero, geom, opts({ mode: 'deltaCentered', shape: 'basic' }))
    expect(out.fills).toHaveLength(3)
    const poc = out.fills.find((f) => f.w === 30)!
    expect(poc.x).toBeCloseTo(CX)
    expect(poc.alpha).toBeCloseTo(0.9)
  })
  it('table：整格底色按 Δ 符号；chipW 160 → bid|ask|vol|Δ 四列右对齐 11px，x = chipX + colW·(k+1) − 2', () => {
    const wide = { ...geom, chipW: 160 }
    const out = layoutFootprintBar(BAR, wide, opts({ mode: 'table' }))
    expect(out.fills.filter((f) => f.side === 1)).toHaveLength(2)
    expect(out.fills.filter((f) => f.side === 0)).toHaveLength(1)
    expect(out.fills.every((f) => f.x === CX - 80 && f.w === 160)).toBe(true)
    const chipX = CX - 80
    const poc = out.texts.filter((t) => t.y === 200 - 24 + 11.5 && t.align === 'right')
    expect(poc.map((t) => t.s)).toEqual(['1.2K', '1.8K', '3.0K', '+600'])
    expect(poc.map((t) => t.x)).toEqual([chipX + 38, chipX + 78, chipX + 118, chipX + 158])
    expect(poc.every((t) => t.font === `11px ${FOOTPRINT_FONT_FAMILY}`)).toBe(true)
    expect(out.outlines.find((o) => o.color === '#E4B33D')).toMatchObject({ x: chipX, w: 160 })
  })
  it('table：列宽不够先降字号到 7px（chipW 100 → 8px）；再不够（chipW 60）只留底色 + footer', () => {
    const mid = layoutFootprintBar(BAR, { ...geom, chipW: 100 }, opts({ mode: 'table' }))
    const cells = mid.texts.filter((t) => t.align === 'right')
    expect(cells).toHaveLength(12)
    expect(cells.every((t) => t.font === `8px ${FOOTPRINT_FONT_FAMILY}`)).toBe(true)
    const narrow = layoutFootprintBar(BAR, geom, opts({ mode: 'table' }))
    expect(narrow.fills).toHaveLength(3)
    expect(narrow.texts.map((t) => t.s)).toEqual(['V: 5.0K', 'D: +400'])
  })
  it('trades：宽/alpha 随本 bar 最大笔数归一，文字 = 笔数，缺省档显示 —；Mono 中性色', () => {
    const lv = [
      { ...LEVELS[0], trades: 3 },
      { ...LEVELS[1], trades: 9 },
      { ...LEVELS[2] },
    ]
    const out = layoutFootprintBar({ ...BAR, levels: lv }, geom, opts({ mode: 'trades' }))
    expect(out.fills.every((f) => f.side === 2)).toBe(true)
    const widths = out.fills.map((f) => f.w).sort((a, b) => a - b)
    expect(widths[0]).toBeCloseTo(14)
    expect(widths[1]).toBeCloseTo(14 + (3 / 9) * 46)
    expect(widths[2]).toBeCloseTo(60)
    for (const f of out.fills) expect(f.x + f.w / 2).toBeCloseTo(CX)
    expect(out.texts.filter((t) => t.align === 'center').map((t) => t.s)).toEqual(['3', '9', '—', 'V: 5.0K', 'D: +400'])
  })
  it('time：宽随驻留归一，文字 = 秒（1 位小数），缺省 —；Delta-tinted 时按符号取色', () => {
    const lv = [
      { ...LEVELS[0], dwellMs: 1500 },
      { ...LEVELS[1], dwellMs: 3000 },
      { ...LEVELS[2] },
    ]
    const out = layoutFootprintBar({ ...BAR, levels: lv }, geom, opts({ mode: 'time', volumeColoring: 'deltaTinted' }))
    expect(out.fills.filter((f) => f.side === 1)).toHaveLength(2)
    expect(out.fills.filter((f) => f.side === 0)).toHaveLength(1)
    const widths = out.fills.map((f) => f.w).sort((a, b) => a - b)
    expect(widths).toEqual([14, 37, 60])
    expect(out.texts.filter((t) => t.align === 'center').map((t) => t.s)).toEqual(['1.5s', '3.0s', '—', 'V: 5.0K', 'D: +400'])
  })
  it('trades / time 全部缺省 → 条宽 chipMin、alpha 最低档，文字全为 —', () => {
    const out = layoutFootprintBar(BAR, geom, opts({ mode: 'trades' }))
    expect(out.fills.every((f) => f.w === 14)).toBe(true)
    expect(out.texts.filter((t) => t.s === '—')).toHaveLength(3)
  })
})
