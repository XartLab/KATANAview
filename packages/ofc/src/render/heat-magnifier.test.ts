// heat-magnifier.test.ts —— Magnifier 纯函数（CERE-338）：文案精确 `Price: 67500 | Time: 12:35 | Depth: 250 BTC`、
// 行内主导档命中、自适应宽、左侧优先定位 / 避让 bar tooltip、复用 drawTooltip 落笔。

import { describe, expect, it } from 'vitest'
import { buildMagnifierModel, drawMagnifier, findHeatCell, magnifierPosition, magnifierText, magnifierWidth, MAGNIFIER_OFFSET } from './heat-magnifier'
import { TOOLTIP_BORDER, TOOLTIP_FONT, TOOLTIP_PAD, tooltipHeight } from './tooltip'
import type { EngineTheme } from '../types'

describe('magnifierText', () => {
  it('PRD §4 精确文案：`Price: 67500 | Time: 12:35 | Depth: 250 BTC`', () => {
    expect(magnifierText({ price: 67500, tick: 1, time: 0, depth: 250, unit: 'BTC', timeLabel: () => '12:35' })).toBe('Price: 67500 | Time: 12:35 | Depth: 250 BTC')
  })

  it('默认时间标签 = 本地 HH:MM（与 bar tooltip 同口径）；无单位不带尾缀；价格按 tick 位数；量按 fmtQty', () => {
    const ts = new Date(2026, 0, 1, 12, 35).getTime() / 1000
    expect(magnifierText({ price: 67500, tick: 1, time: ts, depth: 250, unit: 'BTC' })).toBe('Price: 67500 | Time: 12:35 | Depth: 250 BTC')
    expect(magnifierText({ price: 100.03, tick: 0.01, time: ts, depth: 270, unit: '' })).toBe('Price: 100.03 | Time: 12:35 | Depth: 270')
    expect(magnifierText({ price: 1.2346, tick: 0.001, time: ts, depth: 0.5, unit: 'ETH' })).toBe('Price: 1.235 | Time: 12:35 | Depth: 0.5 ETH')
    expect(magnifierText({ price: 50, tick: 1, time: ts, depth: 12_345, unit: 'BTC' })).toBe('Price: 50 | Time: 12:35 | Depth: 12.3k BTC')
  })

  it('buildMagnifierModel：无标题单段单行；magnifierWidth = 文本宽 + 2 × PAD', () => {
    const m = buildMagnifierModel('abc')
    expect(m).toEqual({ title: '', sections: [[{ kind: 'text', text: 'abc' }]] })
    expect(tooltipHeight(m)).toBe(TOOLTIP_PAD * 2 + 14)
    expect(magnifierWidth((s) => s.length * 6.4, 'abc')).toBe(Math.ceil(19.2) + TOOLTIP_PAD * 2)
  })
})

describe('findHeatCell', () => {
  const levels = new Map<number, { bid: number; ask: number }>([
    [100.01, { bid: 200, ask: 0 }],
    [100.02, { bid: 0, ask: 540 }], // 同行更大 → 主导
    [100.03, { bid: 10, ask: 0 }],
  ])
  const rowOf = (p: number) => (p === 100.03 ? 17 : 18)

  it('同行多档取 max(bid/n, ask/n) 最大者，量按 n 折算，报主导侧', () => {
    expect(findHeatCell(levels, 2, 18, rowOf)).toEqual({ price: 100.02, depth: 270, side: 'ask' })
    expect(findHeatCell(levels, 1, 17, rowOf)).toEqual({ price: 100.03, depth: 10, side: 'bid' })
  })

  it('行无档 / 量 0 / 钳制外 → null；n=0 视为 1', () => {
    expect(findHeatCell(levels, 1, 5, rowOf)).toBeNull()
    expect(findHeatCell(new Map([[100.01, { bid: 0, ask: 0 }]]), 1, 18, rowOf)).toBeNull()
    expect(findHeatCell(levels, 1, 18, rowOf, { priceLo: 100.03 })).toBeNull()
    expect(findHeatCell(levels, 0, 17, rowOf)).toEqual({ price: 100.03, depth: 10, side: 'bid' })
  })
})

describe('magnifierPosition', () => {
  const base = { w: 262, h: 30, plotW: 836, plotH: 480 }

  it('左侧放得下 → 指针左 12px、垂直居中、纵向钳在绘图区内', () => {
    expect(magnifierPosition({ ...base, x: 796, y: 200 })).toEqual({ x: 796 - MAGNIFIER_OFFSET - 262, y: 185 })
    expect(magnifierPosition({ ...base, x: 796, y: 2 })).toEqual({ x: 522, y: 4 })
    expect(magnifierPosition({ ...base, x: 796, y: 479 })).toEqual({ x: 522, y: 480 - 30 - 4 })
  })

  it('左侧放不下 → 右侧 12px；与 avoid（bar tooltip）横向重叠时先放其上、上方不够再放其下；右缘钳位', () => {
    expect(magnifierPosition({ ...base, x: 100, y: 200 })).toEqual({ x: 112, y: 185 })
    const avoid = { x: 112, y: 146, w: 260, h: 180 }
    expect(magnifierPosition({ ...base, x: 100, y: 200, avoid })).toEqual({ x: 112, y: 146 - 30 - 4 })
    expect(magnifierPosition({ ...base, x: 100, y: 30, avoid: { ...avoid, y: 4 } })).toEqual({ x: 112, y: 4 + 180 + 4 })
    // 不重叠（avoid 在别处）→ 仍垂直居中
    expect(magnifierPosition({ ...base, x: 100, y: 200, avoid: { x: 600, y: 0, w: 100, h: 100 } })).toEqual({ x: 112, y: 185 })
    expect(magnifierPosition({ ...base, x: 830, y: 200, w: 830 })).toEqual({ x: 4, y: 185 })
  })
})

describe('drawMagnifier', () => {
  it('复用 drawTooltip 盒样式（#0d0d0d alpha 0.92 / #262635 边 / 10px 等宽），宽按文本自适应，落在左侧', () => {
    const calls: Array<Record<string, unknown>> = []
    const state = { fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0 }
    const rec = (fn: string) => (...args: unknown[]) => calls.push({ fn, args, ...state })
    const ctx = { ...state, fillRect: rec('fillRect'), strokeRect: rec('strokeRect'), fillText: rec('fillText'), measureText: (s: string) => ({ width: s.length * 6 }) }
    for (const k of Object.keys(state) as Array<keyof typeof state>) {
      Object.defineProperty(ctx, k, { get: () => state[k], set: (v) => ((state as Record<string, unknown>)[k] = v) })
    }
    const text = 'Price: 67500 | Time: 12:35 | Depth: 250 BTC'
    const t = { text: '#eee', labelText: '#999' } as EngineTheme
    drawMagnifier(ctx as unknown as CanvasRenderingContext2D, buildMagnifierModel(text), { x: 796, y: 200, plotW: 836, plotH: 480 }, t, { buy: '#0f0', sell: '#f00' })
    const w = text.length * 6 + TOOLTIP_PAD * 2
    const x = 796 - MAGNIFIER_OFFSET - w
    expect(calls[0]).toMatchObject({ fn: 'fillRect', args: [x, 185, w, 30], fillStyle: 'rgba(13, 13, 13, 0.92)' })
    expect(calls[1]).toMatchObject({ fn: 'strokeRect', args: [x + 0.5, 185.5, w - 1, 29], strokeStyle: TOOLTIP_BORDER })
    expect(calls[2]).toMatchObject({ fn: 'fillText', args: [text, x + TOOLTIP_PAD, 185 + TOOLTIP_PAD + 2], font: TOOLTIP_FONT, fillStyle: '#eee' })
    // 空模型不落笔
    drawMagnifier(ctx as unknown as CanvasRenderingContext2D, { title: '', sections: [] }, { x: 796, y: 200, plotW: 836, plotH: 480 }, t, { buy: '#0f0', sell: '#f00' })
    expect(calls).toHaveLength(3)
  })
})
