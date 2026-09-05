// render/cluster-search.test.ts —— ATAS Cluster Search（CERE-337）：七种条件各一条、AND 语义、空规则、高亮布局三种样式、CS 信号、setOptions 校验。
import { describe, expect, it } from 'vitest'
import { withAlpha } from '../paint'
import type { FootprintBar, FootprintLevel } from '../types'
import type { FpText } from './footprint-layout'
import {
  clusterSearchHits,
  clusterSearchLabel,
  clusterSearchRuleActive,
  clusterSearchSignals,
  describeClusterSearchRule,
  drawClusterSearchHighlights,
  layoutClusterSearch,
  matchClusterSearchLevel,
  normalizeClusterSearchRules,
  recolorClusterSearchTexts,
  CLUSTER_SEARCH_BORDER_WIDTH,
  CLUSTER_SEARCH_FILL_ALPHA,
  CLUSTER_SEARCH_MAX_RULES,
  type ClusterSearchRule,
} from './cluster-search'

const lv = (price: number, bid: number, ask: number, extra?: Partial<FootprintLevel>): FootprintLevel => ({ price, bidVolume: bid, askVolume: ask, ...extra })
const rule = (r: Partial<ClusterSearchRule>): ClusterSearchRule => ({ color: '#E4B33D', style: 'fill', ...r })

describe('matchClusterSearchLevel（七种条件各一条 + AND）', () => {
  const big = lv(100.02, 40, 160, { trades: 12, dwellMs: 2500 })
  const small = lv(100.01, 30, 20, { trades: 3, dwellMs: 400 })
  it('Volume ≥', () => {
    expect(matchClusterSearchLevel(big, rule({ volumeGte: 200 }))).toBe(true)
    expect(matchClusterSearchLevel(small, rule({ volumeGte: 200 }))).toBe(false)
  })
  it('Delta ≥ / Delta ≤', () => {
    expect(matchClusterSearchLevel(big, rule({ deltaGte: 100 }))).toBe(true)
    expect(matchClusterSearchLevel(small, rule({ deltaGte: 100 }))).toBe(false)
    expect(matchClusterSearchLevel(small, rule({ deltaLte: -10 }))).toBe(true)
    expect(matchClusterSearchLevel(big, rule({ deltaLte: -10 }))).toBe(false)
  })
  it('Trades ≥（数据源没给 trades 的档不命中）', () => {
    expect(matchClusterSearchLevel(big, rule({ tradesGte: 10 }))).toBe(true)
    expect(matchClusterSearchLevel(small, rule({ tradesGte: 10 }))).toBe(false)
    expect(matchClusterSearchLevel(lv(100, 100, 100), rule({ tradesGte: 1 }))).toBe(false)
  })
  it('Time ≥（秒；dwellMs 缺省不命中）', () => {
    expect(matchClusterSearchLevel(big, rule({ timeGte: 2 }))).toBe(true)
    expect(matchClusterSearchLevel(small, rule({ timeGte: 2 }))).toBe(false)
    expect(matchClusterSearchLevel(lv(100, 100, 100), rule({ timeGte: 0.1 }))).toBe(false)
  })
  it('Bid:Ask ≥ / Ask:Bid ≥（分母 0 且分子 > 0 = ∞ 命中；0/0 不命中）', () => {
    expect(matchClusterSearchLevel(big, rule({ askBidRatioGte: 4 }))).toBe(true)
    expect(matchClusterSearchLevel(big, rule({ askBidRatioGte: 5 }))).toBe(false)
    expect(matchClusterSearchLevel(small, rule({ bidAskRatioGte: 1.5 }))).toBe(true)
    expect(matchClusterSearchLevel(big, rule({ bidAskRatioGte: 1.5 }))).toBe(false)
    expect(matchClusterSearchLevel(lv(100, 0, 5), rule({ askBidRatioGte: 100 }))).toBe(true)
    expect(matchClusterSearchLevel(lv(100, 0, 0), rule({ askBidRatioGte: 1 }))).toBe(false)
  })
  it('同一规则内条件 AND；没有条件的规则恒不命中（clusterSearchRuleActive = false）', () => {
    expect(matchClusterSearchLevel(big, rule({ volumeGte: 200, deltaGte: 100 }))).toBe(true)
    expect(matchClusterSearchLevel(big, rule({ volumeGte: 200, deltaLte: 0 }))).toBe(false)
    expect(clusterSearchRuleActive(rule({}))).toBe(false)
    expect(matchClusterSearchLevel(big, rule({}))).toBe(false)
    expect(describeClusterSearchRule(rule({ volumeGte: 200, deltaLte: -50, askBidRatioGte: 3, timeGte: 2 }))).toBe('vol≥200 · Δ≤-50 · time≥2s · ask:bid≥3')
  })
})

const T0 = 1_700_000_000
function bar(time: number, levels: FootprintLevel[]): FootprintBar {
  const bid = levels.reduce((s, l) => s + l.bidVolume, 0)
  const ask = levels.reduce((s, l) => s + l.askVolume, 0)
  const prices = levels.map((l) => l.price)
  return { time, open: prices[0], high: Math.max(...prices), low: Math.min(...prices), close: prices[prices.length - 1], levels, totalVolume: bid + ask, delta: ask - bid, bidVolume: bid, askVolume: ask, pocPrice: prices[0], pocVolume: 0 }
}

describe('clusterSearchHits / clusterSearchSignals', () => {
  const rules = [rule({ volumeGte: 100 }), rule({ deltaLte: -30, color: '#3B7DD8', style: 'border' }), rule({ askBidRatioGte: 5, color: '#0FBF9F', style: 'text', label: 'BUYERS' })]
  const b0 = bar(T0, [lv(100.03, 10, 80), lv(100.02, 60, 60), lv(100.01, 50, 10), lv(100.0, 0, 0)])
  const b1 = bar(T0 + 60, [lv(100.02, 5, 5)])

  it('逐档命中 → 价格 → 命中规则下标（升序）；零量档跳过；无规则 → 空', () => {
    const hits = clusterSearchHits(b0.levels, rules)
    expect([...hits.entries()]).toEqual([
      [100.03, [2]],
      [100.02, [0]],
      [100.01, [1]],
    ])
    expect(clusterSearchHits(b0.levels, []).size).toBe(0)
    const both = clusterSearchHits([lv(100, 10, 200)], rules)
    expect(both.get(100)).toEqual([0, 2])
  })

  it('命中进 SIGNALS：kind CS、按 barIdx 升序、同 bar 价格从高到低、detail = 标签 + 条件摘要（默认 #n → tooltip 行 `• CS #n …`）', () => {
    const sigs = clusterSearchSignals([b0, b1], rules)
    expect(sigs.map((s) => `${s.barIdx}@${s.price}:${s.detail}`)).toEqual(['0@100.03:BUYERS ask:bid≥5', '0@100.02:#1 vol≥100', '0@100.01:#2 Δ≤-30'])
    expect(sigs.every((s) => s.kind === 'CS' && s.side === undefined && s.barTime === T0)).toBe(true)
    expect(clusterSearchLabel(rules[0], 3)).toBe('#4')
    expect(clusterSearchSignals([b0, b1], [])).toEqual([])
  })
})

describe('layoutClusterSearch / recolorClusterSearchTexts / drawClusterSearchHighlights', () => {
  const rules = [rule({ volumeGte: 100 }), rule({ deltaLte: -30, color: '#3B7DD8', style: 'border' }), rule({ askBidRatioGte: 5, color: '#0FBF9F', style: 'text' })]
  const cellTop = (p: number) => 200 - Math.round((p - 100) / 0.01) * 12
  const geom = { chipX: 110, chipW: 60, rowPx: 11, cellTop }
  const hits = new Map<number, number[]>([
    [100.03, [2]],
    [100.02, [0]],
    [100.01, [1]],
  ])

  it('fill = chip 整格规则色 alpha 0.35；border = 1.5px 规则色边；text = 价 → 色', () => {
    const out = layoutClusterSearch(hits, rules, geom, withAlpha)
    expect(out.fills).toEqual([{ x: 110, y: cellTop(100.02), w: 60, h: 11, color: withAlpha('#E4B33D', CLUSTER_SEARCH_FILL_ALPHA) }])
    expect(out.outlines).toEqual([{ x: 110, y: cellTop(100.01), w: 60, h: 11, color: '#3B7DD8', width: CLUSTER_SEARCH_BORDER_WIDTH }])
    expect([...out.textColors]).toEqual([[100.03, '#0FBF9F']])
  })

  it('text 样式只改行中心那一行的数字色，footer 不动', () => {
    const cy = (p: number) => cellTop(p) + 11 / 2
    const texts: FpText[] = [
      { x: 137, y: cy(100.03), s: '10', align: 'right', color: '#f2f2f2', font: '11px m' },
      { x: 143, y: cy(100.03), s: '80', align: 'left', color: '#f2f2f2', font: '11px m' },
      { x: 137, y: cy(100.02), s: '60', align: 'right', color: '#f2f2f2', font: '11px m' },
      { x: 140, y: 300, s: 'V: 270', align: 'center', color: '#B8BEC8', font: '10px m' },
    ]
    recolorClusterSearchTexts(texts, new Map([[100.03, '#0FBF9F']]), cy)
    expect(texts.map((t) => t.color)).toEqual(['#0FBF9F', '#0FBF9F', '#f2f2f2', '#B8BEC8'])
  })

  it('drawClusterSearchHighlights：fillRect 带合成色、strokeRect 1.5px 后复位 lineWidth', () => {
    const calls: Array<{ fn: string; args: unknown[]; style: string; lw: number }> = []
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, style: ctx.fillStyle, lw: ctx.lineWidth }),
      strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, style: ctx.strokeStyle, lw: ctx.lineWidth }),
    }
    const out = layoutClusterSearch(hits, rules, geom, withAlpha)
    drawClusterSearchHighlights(ctx as unknown as CanvasRenderingContext2D, out.fills, out.outlines)
    expect(calls).toEqual([
      { fn: 'fillRect', args: [110, cellTop(100.02), 60, 11], style: 'rgba(228, 179, 61, 0.35)', lw: 1 },
      { fn: 'strokeRect', args: [110, cellTop(100.01), 60, 11], style: '#3B7DD8', lw: 1.5 },
    ])
    expect(ctx.lineWidth).toBe(1)
  })
})

describe('normalizeClusterSearchRules（setOptions 入口）', () => {
  it('非数组 → []；color 非 #rrggbb / style 非枚举 / 无条件 → 丢弃；条件只收有限数字；label 透传；最多 5 条', () => {
    expect(normalizeClusterSearchRules(undefined)).toEqual([])
    expect(normalizeClusterSearchRules('x')).toEqual([])
    const out = normalizeClusterSearchRules([
      { volumeGte: 100, color: '#E4B33D', style: 'fill', label: '#2' },
      { volumeGte: 100, color: 'gold', style: 'fill' },
      { volumeGte: 100, color: '#E4B33D', style: 'glow' },
      { color: '#E4B33D', style: 'fill' },
      { volumeGte: NaN, deltaLte: '-5', color: '#E4B33D', style: 'fill' },
      { deltaLte: -5, tradesGte: Infinity, color: '#3B7DD8', style: 'text', label: '' },
      null,
      7,
    ])
    expect(out).toEqual([
      { volumeGte: 100, color: '#E4B33D', style: 'fill', label: '#2' },
      { deltaLte: -5, color: '#3B7DD8', style: 'text' },
    ])
    const many = normalizeClusterSearchRules(Array.from({ length: 8 }, (_, i) => ({ volumeGte: i + 1, color: '#E4B33D', style: 'fill' })))
    expect(many).toHaveLength(CLUSTER_SEARCH_MAX_RULES)
    expect(many.map((r) => r.volumeGte)).toEqual([1, 2, 3, 4, 5])
  })
})
