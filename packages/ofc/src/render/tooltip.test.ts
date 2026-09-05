// render/tooltip.test.ts —— 两级 tooltip 纯函数直测（CERE-336）：已知 bar → 每个字段文本精确匹配；比例条两段宽度。

import { describe, expect, it } from 'vitest'
import type { EngineTheme, FootprintLevel } from '../types'
import type { Signal } from '../signals'
import {
  TOOLTIP_PAD,
  TOOLTIP_RATIO_W,
  TOOLTIP_ROW_H,
  TOOLTIP_TITLE_H,
  TOOLTIP_W,
  buildBarTooltip,
  buildCellTooltip,
  drawTooltip,
  fmtPct,
  tooltipHeight,
  type TooltipModel,
} from './tooltip'

const TICK = 0.01
const COLORS = { buy: '#0FBF9F', sell: '#F23645' }
/** 三档：POC 100.01（12|18），其余 4|6、7|3；总 bid 23 / ask 27 → total 50，Δ +4 */
const LEVELS: FootprintLevel[] = [
  { price: 100.02, bidVolume: 4, askVolume: 6, trades: 3, dwellMs: 1500 },
  { price: 100.01, bidVolume: 12, askVolume: 18, trades: 9, dwellMs: 3000 },
  { price: 100.0, bidVolume: 7, askVolume: 3 },
]
const T0 = 1_700_000_000
const label = () => '12:34'

function bar(over: Partial<Parameters<typeof buildBarTooltip>[0]> = {}) {
  return buildBarTooltip({
    barIdx: 42,
    barTime: T0,
    levels: LEVELS,
    pocPrice: 100.01,
    pocVolume: 30,
    tick: TICK,
    volumeUnit: 'coin',
    valueAreaPct: 70,
    colors: COLORS,
    timeLabel: label,
    ...over,
  })
}
const texts = (m: TooltipModel) => m.sections.flat().map((r) => (r.kind === 'text' ? r.text : `[ratio ${r.label} ${r.buyPct}/${r.sellPct}]`))

describe('fmtPct', () => {
  it('1 位小数、正数带 +、0 与负数不加 +；非有限 → —', () => {
    expect(fmtPct(35.24)).toBe('+35.2%')
    expect(fmtPct(-47.06)).toBe('-47.1%')
    expect(fmtPct(0)).toBe('0.0%')
    expect(fmtPct(7.8, false)).toBe('7.8%')
    expect(fmtPct(NaN)).toBe('—')
  })
})

describe('buildBarTooltip（TapeDelta 版式 + ATAS 字段，coin 单位）', () => {
  it('标题 Bar #n · HH:MM；bar 段 Volume / Delta(+%) / 比例条 / POC / Max Δ / Levels', () => {
    const m = bar()
    expect(m.title).toBe('Bar #42 · 12:34')
    expect(m.sections).toHaveLength(2) // 无 level / 无信号：bar 段 + ATAS 段
    expect(texts(m)).toEqual([
      'Volume 50.00',
      'Delta +4.00 (+8.0%)',
      '[ratio Buy 54%  Sell 46% 54/46]',
      'POC 100.01  30.00',
      'Max Δ +6.00 @ 100.01',
      'Levels 3',
      'Trades 12  Time 3.0s',
      'VAH 100.02  VAL 100.01',
    ])
    const d = m.sections[0][1]
    expect(d.kind === 'text' && d.color).toBe(COLORS.buy)
  })
  it('LEVEL 段：指针所在档的占比 / Bid Ask Δ(+%)；负 Δ 取卖色', () => {
    const m = bar({ level: LEVELS[2] })
    expect(m.sections).toHaveLength(3)
    expect(texts(m).slice(0, 2)).toEqual(['LEVEL @ 100.00  20.0% of bar', 'Bid 7.00  Ask 3.00  Δ -4.00 (-40.0%)'])
    const r = m.sections[0][1]
    expect(r.kind === 'text' && r.color).toBe(COLORS.sell)
  })
  it('USD 单位：量 × 价 → 名义缩写；bar.trades 优先于档位求和；Naked / Filled 行；SIGNALS 段', () => {
    const sig: Signal = { kind: 'IMB', barIdx: 42, barTime: T0, price: 100.01, side: 'buy', strength: 1, detail: 'Imbalance Stack' }
    const m = bar({ volumeUnit: 'usd', trades: 99, npoc: { status: 'filled', filledAt: T0 + 60 }, signals: [sig] })
    const t = texts(m)
    expect(t[0]).toBe('Volume 5.0K')
    expect(t[1]).toBe('Delta +400 (+8.0%)')
    expect(t).toContain('Trades 99  Time 3.0s')
    expect(t).toContain('POC Filled  filled at 12:34')
    expect(m.sections[m.sections.length - 1].map((r) => (r.kind === 'text' ? r.text : ''))).toEqual(['SIGNALS', '▲ IMB Imbalance Stack  100.01'])
    const naked = bar({ npoc: { status: 'naked' } })
    expect(texts(naked)).toContain('POC Naked')
  })
  it('无 trades / dwell 数据 → —；空档位 → Levels 0 且无 Max Δ / VA 行', () => {
    const m = bar({ levels: [{ price: 100, bidVolume: 5, askVolume: 5 }] })
    expect(texts(m)).toContain('Trades —  Time —')
    const empty = bar({ levels: [] })
    expect(texts(empty)).toEqual(['Volume 0.00', 'Delta 0.00 (0.0%)', '[ratio Buy 50%  Sell 50% 50/50]', 'POC 100.01  30.00', 'Levels 0', 'Trades —  Time —'])
  })
})

describe('buildCellTooltip（六行简版）', () => {
  it('Price level / Bid volume / Ask volume / Delta / Imbalance ratio / Aggressor side', () => {
    const m = buildCellTooltip({ price: 100.01, level: LEVELS[1], tick: TICK, volumeUnit: 'coin', colors: COLORS, imbalance: { side: 'buy', ratio: 2.57, isStacked: true } })
    expect(m.title).toBe('')
    expect(texts(m)).toEqual(['Price level 100.01', 'Bid volume 12.00', 'Ask volume 18.00', 'Delta +6.00', 'Imbalance ratio 2.6× Buy (stacked)', 'Aggressor side Buy'])
    const none = buildCellTooltip({ price: 100.0, level: LEVELS[2], tick: TICK, volumeUnit: 'coin', colors: COLORS })
    expect(texts(none).slice(3)).toEqual(['Delta -4.00', 'Imbalance ratio —', 'Aggressor side Sell'])
  })
})

describe('tooltipHeight / drawTooltip', () => {
  const theme = { text: '#f2f2f2', labelText: '#B8BEC8' } as unknown as EngineTheme
  function recorder() {
    const calls: Array<{ fn: string; args: unknown[]; fillStyle: string; font: string }> = []
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      font: '',
      textAlign: '',
      textBaseline: '',
      fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle, font: ctx.font }),
      strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, fillStyle: ctx.fillStyle, font: ctx.font }),
      fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, font: ctx.font }),
    }
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
  }
  it('高度 = pad×2 + 标题 16 + 行数×14 + 分段 (5+1+5)；比例条两段宽 = 68% / 32% × 120', () => {
    const m: TooltipModel = {
      title: 'Bar #1 · 00:00',
      sections: [[{ kind: 'text', text: 'a' }], [{ kind: 'ratio', label: 'Buy 68%  Sell 32%', buyPct: 68, sellPct: 32 }, { kind: 'text', text: 'b', dim: true }]],
    }
    expect(tooltipHeight(m)).toBe(TOOLTIP_PAD * 2 + TOOLTIP_TITLE_H + 3 * TOOLTIP_ROW_H + 11)
    const { ctx, calls } = recorder()
    drawTooltip(ctx, m, 10, 20, theme, COLORS)
    const box = calls[0]
    expect(box).toMatchObject({ fn: 'fillRect', args: [10, 20, TOOLTIP_W, tooltipHeight(m)], fillStyle: 'rgba(13, 13, 13, 0.92)' })
    expect(calls[1]).toMatchObject({ fn: 'strokeRect' })
    const title = calls.find((c) => c.fn === 'fillText' && c.args[0] === 'Bar #1 · 00:00')!
    expect(title.font).toBe('bold 11px ui-monospace, monospace')
    const bars = calls.filter((c) => c.fn === 'fillRect' && (c.fillStyle === COLORS.buy || c.fillStyle === COLORS.sell))
    expect(bars).toHaveLength(2)
    expect(bars[0].args[2]).toBeCloseTo(0.68 * TOOLTIP_RATIO_W)
    expect(bars[1].args[2]).toBeCloseTo(0.32 * TOOLTIP_RATIO_W)
    expect(bars[1].args[0]).toBeCloseTo((bars[0].args[0] as number) + 0.68 * TOOLTIP_RATIO_W)
    const dim = calls.find((c) => c.fn === 'fillText' && c.args[0] === 'b')!
    expect(dim.fillStyle).toBe('#B8BEC8')
    // 分段线：1px 高的 #262635 fillRect
    expect(calls.some((c) => c.fn === 'fillRect' && c.fillStyle === '#262635' && c.args[3] === 1)).toBe(true)
  })
})
