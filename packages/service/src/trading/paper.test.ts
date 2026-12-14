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
  const prints: { price: number }[] = []
  paper.feed.tape(STOCK, (batch) => prints.push(...batch))
  const quote = (last: number, prevClose: number) =>
    push!(new Map([[STOCK, { last, prevClose } as unknown as Quote24h]]))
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

  it('行情到了，规则判断通过', () => {
    const { paper, quote } = setup()
    quote(20, 20)
    const result = paper.rules.ashare({ instrument: STOCK, now: NOW, held: 0, fills: [], pendingSells: [] })
    expect(result.ok).toBe(true)
  })

  it('T+1 可卖由台账包的同一个函数算（#2788）：今天买的锁住、挂着的卖单占用，次一交易日恢复', () => {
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
