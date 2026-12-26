// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import { createPaper } from './paper.ts'
import type { ReplayScope } from './venues.ts'

// 模拟盘的 A 股规则接线（#1108）：涨跌停价由实时行情的昨收算，封板判断（sealed）走的是真的 limitPrices，不是桩。
// 主板 10%：昨收 20 元，涨停 22.00、跌停 18.00（规则见 market 包的 rulesFor / limitPrices）。

const STOCK = '605990.XSHG'
const NOW = Date.parse('2026-10-08T10:30:00+08:00')

function setup() {
  let push: ((batch: Map<string, Quote24h>) => void) | null = null
  const scope = {
    clock: { now: () => NOW, every: () => () => {} },
    sources: { list: () => [{ id: 'sim', venues: ['XSHG'] }] },
    resolve: () => ({
      subscribeQuotes: (_: string[], onBatch: (batch: Map<string, Quote24h>) => void) => {
        push = onBatch
        return () => {}
      },
    }),
  } as unknown as ReplayScope
  const paper = createPaper(scope, ['sim'], () => false)
  const prints: { price: number; time: number; reference?: true }[] = []
  paper.feed.tape(STOCK, (batch) => prints.push(...batch))
  const quote = (last: number, prevClose: number, patch: Partial<Quote24h> = {}) =>
    push!(new Map([[STOCK, { last, prevClose, quoteTime: NOW, ...patch } as unknown as Quote24h]]))
  return { paper, prints, quote }
}

describe('模拟盘 A 股规则', () => {
  it('没收到实时行情（没有昨收）前，规则判断拒绝并写原因', () => {
    const { paper } = setup()
    const result = paper.rules.ashare({ instrument: STOCK, now: NOW, held: 0, fills: [], pendingSells: [] })
    expect(result).toMatchObject({ ok: false, code: 'venue' })
  })

  it('行情进来后，涨停价上封板、跌停价上封板，中间价不封', () => {
    const { paper, prints, quote } = setup()
    quote(20, 20)
    expect(prints).toHaveLength(1)
    expect(paper.rules.sealed(STOCK, 22, NOW)).toBe('up')
    expect(paper.rules.sealed(STOCK, 21.99, NOW)).toBeNull()
    expect(paper.rules.sealed(STOCK, 18, NOW)).toBe('down')
    expect(paper.rules.sealed(STOCK, 18.01, NOW)).toBeNull()
  })

  it('合成的那一笔用数据源的时刻；不是当天的、停牌的、没时刻的只给参考价，不撮合', () => {
    const { prints, quote } = setup()
    quote(20, 20, { quoteTime: NOW - 3000 })
    quote(20, 20, { quoteTime: NOW - 86_400_000 })
    quote(20, 20, { halted: true })
    quote(20, 20, { quoteTime: undefined })
    expect(prints.map((print) => [print.time, print.reference ?? false])).toEqual([
      [NOW - 3000, false],
      [NOW - 86_400_000, true],
      [NOW, true],
      [NOW, true],
    ])
  })

  it('行情到了，规则判断通过', () => {
    const { paper, quote } = setup()
    quote(20, 20)
    const result = paper.rules.ashare({ instrument: STOCK, now: NOW, held: 0, fills: [], pendingSells: [] })
    expect(result.ok).toBe(true)
  })

  it('T+1 可卖由台账包的同一个函数算：今天买的锁住、挂着的卖单占用，次一交易日恢复', () => {
    const { paper, quote } = setup()
    quote(20, 20)
    const yesterday = Date.parse('2026-09-30T10:00:00+08:00')
    const fills = [
      { side: 'buy' as const, qty: '500', time: yesterday },
      { side: 'buy' as const, qty: '300', time: NOW - 60_000 },
    ]
    const today = paper.rules.ashare({ instrument: STOCK, now: NOW, held: 800, fills, pendingSells: ['200'] })
    expect(today.ok && today.context).toMatchObject({ held: '800', sellable: '300' })
    // 国庆长假后的第一个交易日是 10-08：长假前买的那一批早就能卖
    const nextDay = Date.parse('2026-10-09T10:30:00+08:00')
    const later = paper.rules.ashare({ instrument: STOCK, now: nextDay, held: 800, fills, pendingSells: [] })
    expect(later.ok && later.context).toMatchObject({ sellable: '800' })
  })
})

describe('下一次集合竞价（#3044）', () => {
  const at = (text: string) => Date.parse(`${text}+08:00`)
  it('开盘取 9:30、收盘取 15:00（规则表的时段），跳过周末与休市日', () => {
    const { paper } = setup()
    const next = paper.rules.auction!
    // 2026-10-08 周四 10:30：今天的开盘过了，下一个开盘是周五；今天的收盘还没到
    expect(next(STOCK, 'open', NOW)).toMatchObject({ day: '2026-10-09', at: at('2026-10-09T09:30:00') })
    expect(next(STOCK, 'close', NOW)).toMatchObject({ day: '2026-10-08', at: at('2026-10-08T15:00:00') })
    // 周五收盘以后：下一个开盘是周一
    expect(next(STOCK, 'open', at('2026-10-09T15:30:00'))).toMatchObject({
      day: '2026-10-12',
      at: at('2026-10-12T09:30:00'),
    })
    // 国庆休市（2026-10-01 至 10-07）里下的单：等到 10-08 开盘
    expect(next(STOCK, 'open', at('2026-10-02T20:00:00'))).toMatchObject({
      day: '2026-10-08',
      at: at('2026-10-08T09:30:00'),
    })
    // 正好在 9:30 那一刻：等的是下一个（不含这一刻）
    expect(next(STOCK, 'open', at('2026-10-08T09:30:00'))?.day).toBe('2026-10-09')
    expect(next('BTCUSDT.P', 'open', NOW)).toBeNull()
    // 这一次集合竞价从什么时候开始：开盘 9:15、收盘 14:57
    expect(next(STOCK, 'open', NOW)?.from).toBe(at('2026-10-09T09:15:00'))
    expect(next(STOCK, 'close', NOW)?.from).toBe(at('2026-10-08T14:57:00'))
  })

  it('涨跌停价从实时行情的昨收算', () => {
    const { paper, quote } = setup()
    expect(paper.rules.limits!(STOCK, NOW)).toBeNull()
    quote(20, 20)
    expect(paper.rules.limits!(STOCK, NOW)).toEqual({ up: 22, down: 18 })
  })
})
