// render/footprint-layout.test.ts —— layoutFootprintBar / lodOf 纯函数直测（CERE-327）。
// 与 engine.footprint.test.ts 的区别：这里不经 canvas 替身，直接断言 fills/outlines/texts 的几何与文案。

import { describe, expect, it } from 'vitest'
import { FOOTPRINT_PALETTES } from '../options'
import { withAlpha } from '../paint'
import { FOOTPRINT_FONT_FAMILY, layoutFootprintBar, lodOf, type FootprintBarGeom, type FootprintLayoutOpts } from './footprint-layout'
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
