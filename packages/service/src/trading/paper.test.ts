// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import type { RawPrint } from '@katanaview/execution/venues'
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

describe('永续的标记价（#3255）：强平按它算', () => {
  const PERP = 'BTCUSDT-PERP.BINANCE'
  const setupMark = (ref = PERP) => {
    let quotes: ((batch: Map<string, Quote24h>) => void) | null = null
    let link: (up: boolean) => void = () => {}
    let tradeLink: (up: boolean) => void = () => {}
    let trades: (batch: { id: string; time: number; price: number; amount: number; side: 'buy' }[]) => void = () => {}
    const stopped: string[] = []
    let clock = NOW - 1000
    const scope = {
      clock: { now: () => NOW, every: () => () => {} },
      sources: { list: () => [{ id: 'binance', venues: ['BINANCE'] }] },
      resolve: () => ({
        subscribeQuotes: (_: string[], onBatch: typeof quotes, onStatus: typeof link) => {
          quotes = onBatch
          link = onStatus
          return () => stopped.push('quotes')
        },
        feed: {
          subscribeTrades: (_: unknown, onTrades: typeof trades, onStatus: typeof link) => {
            trades = onTrades
            tradeLink = onStatus
            return () => stopped.push('trades')
          },
        },
      }),
    } as unknown as ReplayScope
    const paper = createPaper(scope, ['binance'], () => true)
    const states: boolean[] = []
    const seen: [price: number, mark: number | undefined, kind: 'print' | 'reference'][] = []
    const raws: RawPrint[] = []
    const stop = paper.feed.tape(
      ref,
      (batch) => {
        raws.push(...batch)
        seen.push(
          ...batch.map((raw) => [raw.price, raw.mark, raw.reference ? 'reference' : 'print'] as (typeof seen)[0]),
        )
      },
      (up) => states.push(up),
    )
    return {
      seen,
      raws,
      states,
      tradeLink: (up: boolean) => tradeLink(up),
      stop,
      stopped,
      asked: () => quotes !== null,
      mark: (markPrice?: number, markTime = (clock += 1)) =>
        quotes!(new Map([[ref, { last: 100, markPrice, markTime } as unknown as Quote24h]])),
      link: (up: boolean) => link(up),
      trade: (price: number) => trades([{ id: String(price), time: NOW, price, amount: 1, side: 'buy' }]),
    }
  }

  it('标记价带在逐笔上；没有新成交时标记价动了也推，只当参考价、不撮合；断了先留着，下一笔成交来才退回没有标记价', () => {
    const env = setupMark()
    env.mark(99) // 一笔成交都没有：没有价可带，先记着
    expect(env.seen).toEqual([])
    env.trade(100)
    env.mark(98)
    env.mark(98) // 没变不推
    env.mark(undefined) // 这一批没带标记价：沿用上一个
    env.trade(101)
    env.link(false)
    env.trade(102)
    expect(env.seen).toEqual([
      [100, 99, 'print'],
      [100, 98, 'reference'],
      [101, 98, 'print'],
      [102, undefined, 'print'],
    ])
    env.stop()
    expect(env.stopped.sort()).toEqual(['quotes', 'trades'])
  })

  it('成交和标记价都断了才算价停住，留着断开前的标记价；有一样还在走就没停', () => {
    const env = setupMark()
    env.tradeLink(true)
    env.trade(100)
    env.mark(98)
    env.tradeLink(false)
    expect(env.states.at(-1)).toBe(true)
    env.link(false)
    expect(env.states.at(-1)).toBe(false)
    expect(env.seen.at(-1)).toEqual([100, 98, 'reference'])
    env.link(true)
    env.mark(98)
    expect(env.states.at(-1)).toBe(true)
    env.link(false)
    env.tradeLink(true)
    expect(env.states.at(-1)).toBe(true)
  })

  it('断线重连：行情里缓存着的旧标记价不算数，等新的一条到了才用', () => {
    const env = setupMark()
    env.trade(1000)
    env.mark(1000, NOW - 5)
    env.link(false)
    env.link(true)
    env.mark(1000, NOW - 5)
    env.trade(990)
    expect(env.seen.at(-1)).toEqual([990, undefined, 'print'])
    env.mark(1000, NOW - 5)
    expect(env.seen.at(-1)).toEqual([990, undefined, 'print'])
    env.mark(991, NOW - 2)
    expect(env.seen.at(-1)).toEqual([990, 991, 'reference'])
  })

  it('标记价作废以后还带着它（oldMark），新的一条到了才去掉：算可用保证金要看它', () => {
    const env = setupMark()
    env.trade(1000)
    env.mark(980, NOW - 5)
    env.link(false)
    env.trade(1000)
    expect(env.raws.at(-1)).toMatchObject({ price: 1000, oldMark: 980 })
    expect(env.raws.at(-1)!.mark).toBeUndefined()
    env.link(true)
    env.trade(1001)
    expect(env.raws.at(-1)).toMatchObject({ oldMark: 980 })
    env.mark(1002, NOW - 2)
    expect(env.raws.at(-1)).toMatchObject({ mark: 1002 })
    expect(env.raws.at(-1)!.oldMark).toBeUndefined()
  })

  it('现货没有标记价：不订', () => {
    const env = setupMark('BTCUSDT.BINANCE')
    env.trade(100)
    expect([env.asked(), env.seen]).toEqual([false, [[100, undefined, 'print']]])
  })
})
