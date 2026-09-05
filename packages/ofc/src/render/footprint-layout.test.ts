// render/footprint-layout.test.ts —— layoutFootprintBar / lodOf 纯函数直测（CERE-327）。
// 与 engine.footprint.test.ts 的区别：这里不经 canvas 替身，直接断言 fills/outlines/texts 的几何与文案。

import { describe, expect, it } from 'vitest'
import { FOOTPRINT_PALETTES } from '../options'
import { withAlpha } from '../paint'
import { FOOTPRINT_FONT_FAMILY, layoutFootprintBar, lodOf, resolveFootprintPalette, type FootprintBarGeom, type FootprintLayoutOpts } from './footprint-layout'
import type { ImbalanceMark } from './imbalance-overlay'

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

describe('layoutFootprintBar · General 组（CERE-330）', () => {
  /** basic bidAsk 默认：sells alpha = 0.18 + 0.72 × bid/18；buys = 0.18 + 0.72 × ask/18 */
  const byRow = (out: ReturnType<typeof layoutFootprintBar>, side: 0 | 1 | 2) =>
    out.fills
      .filter((f) => f.side === side)
      .sort((a, b) => a.y - b.y)
      .map((f) => Number(f.alpha.toFixed(4)))
  const A = (norm: number) => Number((0.18 + 0.72 * norm).toFixed(4))

  describe('colorMode', () => {
    it('default（显式）与省略完全等价', () => {
      expect(layoutFootprintBar(BAR, geom, opts({ colorMode: 'default' }))).toEqual(layoutFootprintBar(BAR, geom, opts()))
    })
    it('volume：bidAsk 两个半格的 alpha 都按总量归一（10/30/10 → 0.42 / 0.9 / 0.42），左右色不变', () => {
      const out = layoutFootprintBar(BAR, geom, opts({ shape: 'basic', colorMode: 'volume' }))
      expect(byRow(out, 0)).toEqual([A(1 / 3), A(1), A(1 / 3)])
      expect(byRow(out, 1)).toEqual([A(1 / 3), A(1), A(1 / 3)])
      // 对照 default：卖半格按 bid/18 归一（POC 12/18 → 0.66）
      const dflt = layoutFootprintBar(BAR, geom, opts({ shape: 'basic' }))
      expect(byRow(dflt, 0)[1]).toBe(A(12 / 18))
    })
    it('delta：整格按 Δ 符号取色（+2 / +6 / −4 → 买 买 卖），alpha 按 |Δ|/max|Δ|（1/3, 1, 2/3）', () => {
      const out = layoutFootprintBar(BAR, geom, opts({ shape: 'basic', colorMode: 'delta' }))
      expect(out.fills).toHaveLength(6)
      expect(out.fills.filter((f) => f.side === 1)).toHaveLength(4)
      expect(out.fills.filter((f) => f.side === 0)).toHaveLength(2)
      expect(byRow(out, 0)).toEqual([A(2 / 3), A(2 / 3)])
      expect(byRow(out, 1)).toEqual([A(1 / 3), A(1 / 3), A(1), A(1)])
      // advanced 同样换色：POC 行的卖条（右缘 = cx）也带 side 1，三档 alpha 按 |Δ| 归一（POC 恒 0.55）
      const adv = layoutFootprintBar(BAR, geom, opts({ colorMode: 'delta' }))
      const leftPoc = adv.fills.find((f) => Math.abs(f.x + f.w - CX) < 1e-9 && f.y === 176)!
      expect(leftPoc.side).toBe(1)
      expect(leftPoc.alpha).toBeCloseTo(0.55)
    })
    it('trades：alpha 按笔数归一（3 / 9 / 缺省 → 0.42 / 0.9 / 0.18），复用 CERE-329 的 level.trades；宽仍按量', () => {
      const lv = [{ ...LEVELS[0], trades: 3 }, { ...LEVELS[1], trades: 9 }, { ...LEVELS[2] }]
      const out = layoutFootprintBar({ ...BAR, levels: lv }, geom, opts({ shape: 'basic', mode: 'volume', colorMode: 'trades' }))
      expect(byRow(out, 2)).toEqual([A(1 / 3), A(1), A(0)])
      const dflt = layoutFootprintBar({ ...BAR, levels: lv }, geom, opts({ shape: 'basic', mode: 'volume' }))
      expect(byRow(dflt, 2)).toEqual([A(1 / 3), A(1), A(1 / 3)])
      const adv = layoutFootprintBar({ ...BAR, levels: lv }, geom, opts({ mode: 'volume', colorMode: 'trades' }))
      expect(adv.fills.map((f) => f.w).sort((a, b) => a - b)).toEqual([14 + (1 / 3) * 46, 14 + (1 / 3) * 46, 60])
    })
    it('time：alpha 按驻留归一（1500 / 3000 / 缺省 → 0.54 / 0.9 / 0.18），bidAsk 左右色保留', () => {
      const lv = [{ ...LEVELS[0], dwellMs: 1500 }, { ...LEVELS[1], dwellMs: 3000 }, { ...LEVELS[2] }]
      const out = layoutFootprintBar({ ...BAR, levels: lv }, geom, opts({ shape: 'basic', colorMode: 'time' }))
      expect(byRow(out, 0)).toEqual([A(0.5), A(1), A(0)])
      expect(byRow(out, 1)).toEqual([A(0.5), A(1), A(0)])
    })
    it('custom：几何 / alpha / side 与 default 完全一致，只把 footer D: 换成 customColors.up；resolveFootprintPalette 换买卖色', () => {
      const custom = { up: '#112233', down: '#445566' }
      const out = layoutFootprintBar(BAR, geom, opts({ colorMode: 'custom', customColors: custom }))
      const dflt = layoutFootprintBar(BAR, geom, opts())
      expect(out.fills).toEqual(dflt.fills)
      expect(out.outlines).toEqual(dflt.outlines)
      expect(out.texts.find((t) => t.s === 'D: +400')!.color).toBe('#112233')
      expect(dflt.texts.find((t) => t.s === 'D: +400')!.color).toBe(FOOTPRINT_PALETTES.default.buy)
      expect(resolveFootprintPalette(FOOTPRINT_PALETTES.default, 'custom', custom)).toEqual({ sell: '#445566', buy: '#112233', neutral: FOOTPRINT_PALETTES.default.neutral })
      expect(resolveFootprintPalette(FOOTPRINT_PALETTES.default, 'custom', undefined)).toBe(FOOTPRINT_PALETTES.default)
      expect(resolveFootprintPalette(FOOTPRINT_PALETTES.default, 'volume', custom)).toBe(FOOTPRINT_PALETTES.default)
    })
  })

  describe('maxVolumeFilter', () => {
    it('总量 < 11 的两档不画：fills 6 → 2、数字只剩 POC 行；footer 仍按全部档位；归一分母不变；lowestBottom 抬到 POC 行', () => {
      const out = layoutFootprintBar(BAR, geom, opts({ maxVolumeFilter: 11 }))
      expect(out.fills).toHaveLength(2)
      expect(out.fills.every((f) => f.y === 176)).toBe(true)
      expect(out.texts.map((t) => t.s)).toEqual(['1.2K', '1.8K', 'V: 5.0K', 'D: +400'])
      expect(out.lowestBottom).toBe(199)
      const basic = layoutFootprintBar(BAR, geom, opts({ shape: 'basic', maxVolumeFilter: 11 }))
      expect(byRow(basic, 0)).toEqual([A(12 / 18)])
      expect(layoutFootprintBar(BAR, geom, opts({ maxVolumeFilter: 0 }))).toEqual(layoutFootprintBar(BAR, geom, opts()))
      expect(layoutFootprintBar(BAR, geom, opts({ maxVolumeFilter: 31 })).fills).toHaveLength(0)
    })
  })

  describe('minTextWidth', () => {
    it('advanced bidAsk 半格可用宽 30：minTextWidth 31 → 无档位数字（footer 保留）；30 → 照画', () => {
      const off = layoutFootprintBar(BAR, geom, opts({ minTextWidth: 31 }))
      expect(off.texts.map((t) => t.s)).toEqual(['V: 5.0K', 'D: +400'])
      expect(off.fills).toHaveLength(6)
      const on = layoutFootprintBar(BAR, geom, opts({ minTextWidth: 30 }))
      expect(on.texts).toEqual(layoutFootprintBar(BAR, geom, opts()).texts)
    })
    it('table 列宽 40 − 3 = 37：minTextWidth 38 → 四列全不画；37 → 照画', () => {
      const wide = { ...geom, chipW: 160 }
      expect(layoutFootprintBar(BAR, wide, opts({ mode: 'table', minTextWidth: 38 })).texts.filter((t) => t.align === 'right')).toHaveLength(0)
      expect(layoutFootprintBar(BAR, wide, opts({ mode: 'table', minTextWidth: 37 })).texts.filter((t) => t.align === 'right')).toHaveLength(12)
    })
  })

  describe('clusterScaling（旧 hybrid 用例：visible_max 5000 / datapoint_max 3000 / level 1500 / weight 0.3）', () => {
    const SCALE_BAR = {
      levels: [
        { price: 100.01, bidVolume: 1000, askVolume: 2000 },
        { price: 100.0, bidVolume: 700, askVolume: 800 },
      ],
      pocPrice: 100.01,
      open: 100.01,
      close: 100.0,
    }
    const visibleMax = { side: 4000, total: 5000, absDelta: 2000, trades: 0, dwell: 0 }
    const alphaAt = (scaling: FootprintLayoutOpts['scaling'], price: number) =>
      layoutFootprintBar(SCALE_BAR, geom, opts({ shape: 'basic', mode: 'volume', scaling, visibleMax })).fills.find((f) => f.y === geom.cellTop(price))!.alpha
    it('datapoint（默认）：1500 / 3000 → 0.54；POC 1', () => {
      expect(alphaAt('datapoint', 100.0)).toBeCloseTo(0.18 + 0.72 * 0.5)
      expect(alphaAt('datapoint', 100.01)).toBeCloseTo(0.9)
      expect(alphaAt(undefined, 100.0)).toBeCloseTo(0.18 + 0.72 * 0.5)
    })
    it('visibleRange：1500 / 5000 → 0.396；POC 3000 / 5000 → 0.612', () => {
      expect(alphaAt('visibleRange', 100.0)).toBeCloseTo(0.18 + 0.72 * 0.3)
      expect(alphaAt('visibleRange', 100.01)).toBeCloseTo(0.18 + 0.72 * 0.6)
    })
    it('hybrid 0.3：effective = 5000×0.3 + 3000×0.7 = 3600 → 1500/3600 → 0.48；POC 3000/3600 → 0.78', () => {
      expect(alphaAt({ hybrid: 0.3 }, 100.0)).toBeCloseTo(0.18 + 0.72 * (1500 / 3600))
      expect(alphaAt({ hybrid: 0.3 }, 100.01)).toBeCloseTo(0.18 + 0.72 * (3000 / 3600))
      // 权重 1 = visibleRange，权重 0 = datapoint
      expect(alphaAt({ hybrid: 1 }, 100.0)).toBeCloseTo(alphaAt('visibleRange', 100.0))
      expect(alphaAt({ hybrid: 0 }, 100.0)).toBeCloseTo(alphaAt('datapoint', 100.0))
    })
    it('bidAsk 单边走 visibleMax.side（ask 2000 / 4000 → 0.54）；advanced 三档也按新分母（1500/5000 < 0.7 → 0.55，POC 0.55）', () => {
      const basic = layoutFootprintBar(SCALE_BAR, geom, opts({ shape: 'basic', scaling: 'visibleRange', visibleMax }))
      expect(basic.fills.find((f) => f.side === 1 && f.y === 176)!.alpha).toBeCloseTo(0.18 + 0.72 * 0.5)
      const adv = layoutFootprintBar(SCALE_BAR, geom, opts({ mode: 'volume', scaling: 'visibleRange', visibleMax }))
      expect(adv.fills.map((f) => f.alpha)).toEqual([0.55, 0.55])
      const advDp = layoutFootprintBar(SCALE_BAR, geom, opts({ mode: 'volume', scaling: 'datapoint', visibleMax }))
      expect(advDp.fills.find((f) => f.y === 176)!.alpha).toBeCloseTo(0.55) // POC 恒 0.55
    })
    it('分母只影响 alpha：advanced chip 宽仍按本 bar 归一；缺 visibleMax 时 visibleRange / hybrid 退回本 bar', () => {
      const vr = layoutFootprintBar(SCALE_BAR, geom, opts({ mode: 'volume', scaling: 'visibleRange', visibleMax }))
      const dp = layoutFootprintBar(SCALE_BAR, geom, opts({ mode: 'volume', scaling: 'datapoint', visibleMax }))
      expect(vr.fills.map((f) => [f.x, f.w])).toEqual(dp.fills.map((f) => [f.x, f.w]))
      expect(layoutFootprintBar(SCALE_BAR, geom, opts({ shape: 'basic', mode: 'volume', scaling: 'visibleRange' }))).toEqual(
        layoutFootprintBar(SCALE_BAR, geom, opts({ shape: 'basic', mode: 'volume' })),
      )
      expect(layoutFootprintBar(SCALE_BAR, geom, opts({ shape: 'basic', mode: 'volume', scaling: { hybrid: 0.3 } }))).toEqual(
        layoutFootprintBar(SCALE_BAR, geom, opts({ shape: 'basic', mode: 'volume' })),
      )
    })
  })

  describe('numberFormat', () => {
    it('raw：USD 不缩写（1200.12 → "1200"）；coin 一律 2 位小数', () => {
      const usd = layoutFootprintBar(BAR, geom, opts({ numberFormat: 'raw' }))
      expect(usd.texts.map((t) => t.s).slice(0, 2)).toEqual(['400', '600'])
      expect(usd.texts.some((t) => t.s === '1200')).toBe(true)
      expect(usd.texts.some((t) => t.s === '1800')).toBe(true)
      expect(usd.texts.some((t) => t.s === '1.2K')).toBe(false)
      const big = { ...BAR, levels: [{ price: 100.01, bidVolume: 12000, askVolume: 18 }] }
      const coin = layoutFootprintBar(big, { ...geom, chipW: 200 }, opts({ volumeUnit: 'coin', numberFormat: 'raw' }))
      expect(coin.texts.map((t) => t.s)).toEqual(['12000.00', '18.00', 'V: 12018.00', 'D: -11982.00'])
    })
    it('k：一律千位（400 → "0.4K"，1200 → "1.2K"）；0 → "0"；≥1e6 仍 M', () => {
      const usd = layoutFootprintBar(BAR, geom, opts({ numberFormat: 'k' }))
      expect(usd.texts.map((t) => t.s).slice(0, 2)).toEqual(['0.4K', '0.6K'])
      expect(usd.texts.some((t) => t.s === '1.2K')).toBe(true)
      const zero = { ...BAR, levels: [{ price: 100.01, bidVolume: 5, askVolume: 5 }, { price: 100.0, bidVolume: 0, askVolume: 12000 }] }
      const out = layoutFootprintBar(zero, { ...geom, chipW: 120 }, opts({ mode: 'delta', numberFormat: 'k' }))
      expect(out.texts.map((t) => t.s)).toEqual(['0', '+1.2M', 'V: 1.2M', 'D: +1.2M'])
    })
    it('auto（显式）= 省略', () => {
      expect(layoutFootprintBar(BAR, geom, opts({ numberFormat: 'auto' }))).toEqual(layoutFootprintBar(BAR, geom, opts()))
    })
  })
})

describe('layoutFootprintBar · 堆叠失衡 Cell Highlights（CERE-344，PRD v2 §6）', () => {
  const mk = (side: 'buy' | 'sell', isStacked: boolean): ImbalanceMark => ({ side, ratio: 3, isStacked })
  const BUY = FOOTPRINT_PALETTES.default.buy
  const SELL = FOOTPRINT_PALETTES.default.sell
  const WHITE = '#f2f2f2'
  const withImb = (entries: Array<[number, ImbalanceMark]>, over: Partial<FootprintLayoutOpts> = {}) =>
    layoutFootprintBar({ ...BAR, imbalances: new Map(entries) }, geom, opts({ cellHighlights: true, ...over }))
  // advanced bidAsk 下三档两侧基线 alpha 全为 0.55（POC 0.55；其余归一 < 0.7 → 0.55）
  const Y02 = geom.cellTop(100.02)

  it('bidAsk advanced：单行买失衡只给该档 ask 条 +0.15；bid 条与其他档不变、无描边；该档 ask 数字取买色，bid 数字仍白', () => {
    const out = withImb([[100.02, mk('buy', false)]])
    const ask = out.fills.find((f) => f.side === 1 && f.y === Y02)!
    const bid = out.fills.find((f) => f.side === 0 && f.y === Y02)!
    expect(ask.alpha).toBeCloseTo(0.55 + 0.15)
    expect(bid.alpha).toBeCloseTo(0.55)
    for (const f of out.fills) if (f.y !== Y02) expect(f.alpha).toBeCloseTo(0.55)
    expect(out.outlines.filter((o) => o.color === BUY || o.color === SELL)).toHaveLength(0)
    expect(out.texts.find((t) => t.s === '600')).toMatchObject({ color: BUY }) // ask 6 × 100.02
    expect(out.texts.find((t) => t.s === '400')).toMatchObject({ color: WHITE }) // bid 4 × 100.02
    expect(out.texts.find((t) => t.s === '1.8K')).toMatchObject({ color: WHITE }) // 非失衡档
  })
  it('堆叠：三档 ask 条各 +0.35 并各描一圈 1px 买色边（矩形 = 该侧条）；三档 ask 数字取买色', () => {
    const out = withImb([
      [100.02, mk('buy', true)],
      [100.01, mk('buy', true)],
      [100.0, mk('buy', true)],
    ])
    const asks = out.fills.filter((f) => f.side === 1)
    for (const a of asks) expect(a.alpha).toBeCloseTo(0.9)
    for (const b of out.fills.filter((f) => f.side === 0)) expect(b.alpha).toBeCloseTo(0.55)
    const edges = out.outlines.filter((o) => o.color === BUY)
    expect(edges).toHaveLength(3)
    for (const a of asks) expect(edges.some((e) => e.x === a.x && e.y === a.y && e.w === a.w && e.h === a.h && e.width === 1)).toBe(true)
    // footer `D: +400` 本就按符号取买色（§7），不在 chip 数字之列
    const cells = out.texts.filter((t) => !t.s.startsWith('V:') && !t.s.startsWith('D:'))
    expect(cells.filter((t) => t.color === BUY).map((t) => t.s).sort()).toEqual(['1.8K', '300', '600'])
    expect(cells.filter((t) => t.color === WHITE).map((t) => t.s).sort()).toEqual(['1.2K', '400', '700'])
  })
  it('单行卖失衡：alpha 钳到 1（basic 高量格 0.9 + 0.15）', () => {
    const out = withImb([[100.01, mk('sell', false)]], { shape: 'basic' })
    // basic：bid 12/18 → 0.18 + 0.72 × 0.667 = 0.66 → +0.15 = 0.81；再堆叠会 +0.35 → 1
    expect(out.fills.find((f) => f.side === 0 && f.y === geom.cellTop(100.01))!.alpha).toBeCloseTo(0.66 + 0.15)
    const stacked = withImb([[100.01, mk('sell', true)]], { shape: 'basic' })
    expect(stacked.fills.find((f) => f.side === 0 && f.y === geom.cellTop(100.01))!.alpha).toBe(1)
    expect(stacked.fills.find((f) => f.side === 1 && f.y === geom.cellTop(100.01))!.alpha).toBeCloseTo(0.9)
  })
  it('delta：作用在整格底色（不看条的方向色）；描边取失衡侧色；本档唯一的数取失衡色', () => {
    const out = withImb(
      [
        [100.0, mk('sell', true)], // Δ −4 → 条本身是卖色
        [100.02, mk('buy', false)], // Δ +2
      ],
      { mode: 'delta' },
    )
    const low = out.fills.find((f) => f.y === geom.cellTop(100.0))!
    expect(low.side).toBe(0)
    expect(low.alpha).toBeCloseTo(0.9)
    expect(out.outlines.find((o) => o.color === SELL)).toMatchObject({ x: low.x, y: low.y, w: low.w, h: low.h, width: 1 })
    expect(out.fills.find((f) => f.y === Y02)!.alpha).toBeCloseTo(0.7)
    expect(out.texts.find((t) => t.s === '-400')).toMatchObject({ color: SELL })
    expect(out.texts.find((t) => t.s === '+200')).toMatchObject({ color: BUY })
    expect(out.texts.find((t) => t.s === '+600')).toMatchObject({ color: WHITE })
  })
  it('table：整格底色加浓；只染该侧那一列（卖 → bid 列）', () => {
    const out = layoutFootprintBar({ ...BAR, imbalances: new Map([[100.01, mk('sell', false)]]) }, { ...geom, chipW: 160 }, opts({ mode: 'table', cellHighlights: true }))
    expect(out.fills.find((f) => f.y === geom.cellTop(100.01))!.alpha).toBeCloseTo(0.7)
    const row = out.texts.filter((t) => t.y === geom.cellTop(100.01) + 11.5)
    expect(row.map((t) => [t.s, t.color])).toEqual([
      ['1.2K', SELL],
      ['1.8K', WHITE],
      ['3.0K', WHITE],
      ['+600', WHITE],
    ])
  })
  it('cellHighlights 关（或缺省）：即使带 imbalances，fills / outlines / texts 与无失衡时逐项相等', () => {
    const plain = layoutFootprintBar(BAR, geom, opts())
    const off = layoutFootprintBar({ ...BAR, imbalances: new Map([[100.02, mk('buy', true)]]) }, geom, opts({ cellHighlights: false }))
    const dflt = layoutFootprintBar({ ...BAR, imbalances: new Map([[100.02, mk('buy', true)]]) }, geom, opts())
    expect(off).toEqual(plain)
    expect(dflt).toEqual(plain)
  })
  it('自定义色：描边与数字用自定义买色；空串的卖色回落到色板；chip 底色只改 alpha 不改 side', () => {
    const out = withImb(
      [
        [100.02, mk('buy', true)],
        [100.0, mk('sell', false)],
      ],
      { imbalanceColors: { buy: '#123456', sell: '' } },
    )
    expect(out.outlines.filter((o) => o.color === '#123456')).toHaveLength(1)
    expect(out.texts.find((t) => t.s === '600')).toMatchObject({ color: '#123456' })
    expect(out.texts.find((t) => t.s === '700')).toMatchObject({ color: SELL })
    expect(out.fills.find((f) => f.side === 1 && f.y === Y02)!.side).toBe(1)
  })
})
