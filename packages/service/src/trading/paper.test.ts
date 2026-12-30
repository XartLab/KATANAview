// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createGateway } from '@katanaview/execution'
import { createLedger, createMemoryPort, type Trade as Fill } from '@katanaview/ledger'
import type { Quote24h } from '@katanaview/market/instruments'
import type { RawPrint } from '@katanaview/execution/venues'
import { simAdapter } from '../dev/sim-source.ts'
import { OrderEventBook } from '@katanaview/market/order-events'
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
    const result = paper.rules.ashare({ instrument: STOCK, now: NOW, held: 0, fills: [], reserved: '0' })
    expect(result).toMatchObject({ ok: false, code: 'venue' })
  })

  it('没有昨收时仍能给保护单提供手数和价位', () => {
    const { paper } = setup()
    expect(
      paper.rules.ashare({ instrument: STOCK, now: NOW, held: 100, fills: [], reserved: '0', needLimits: false }),
    ).toMatchObject({ ok: true, context: { lot: { min: 100, step: 100 }, tickSize: '0.01' } })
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
    const result = paper.rules.ashare({ instrument: STOCK, now: NOW, held: 0, fills: [], reserved: '0' })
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
    const today = paper.rules.ashare({ instrument: STOCK, now: NOW, held: 800, fills, reserved: '200' })
    expect(today.ok && today.context).toMatchObject({ held: '800', reserved: '200', sellable: '300' })
    // 国庆长假后的第一个交易日是 10-08：长假前买的那一批早就能卖
    const nextDay = Date.parse('2026-10-09T10:30:00+08:00')
    expect(paper.rules.settled(STOCK, NOW, fills)).toEqual({ qty: '500', day: '2026-10-08' })
    expect(paper.rules.settled(STOCK, nextDay, fills)).toEqual({ qty: '800', day: '2026-10-09' })
    expect(paper.rules.settled('BTC-USDT', NOW, fills)).toBeNull()
    const later = paper.rules.ashare({ instrument: STOCK, now: nextDay, held: 800, fills, reserved: '0' })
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

describe('最新价和盘口是不是现在的，只看成交逐笔（#3255）：真的行情接线接真的网关', () => {
  const setupGateway = async (PERP = 'BTCUSDT-PERP.BINANCE', firstLimit = '120000', side: 'buy' | 'sell' = 'sell') => {
    const sim = PERP.endsWith('.SIM')
    const timers = new Set<() => void>()
    let now = NOW
    let ids = 0
    let quotes: (batch: Map<string, Quote24h>) => void = () => {}
    let markLink: (up: boolean) => void = () => {}
    let tradeLink: (up: boolean) => void = () => {}
    let trades: (batch: object[]) => void = () => {}
    const scope = {
      clock: { now: () => now, every: () => () => {} },
      sources: { list: () => [{ id: 'binance', venues: ['BINANCE'] }] },
      resolve: () => ({
        subscribeQuotes: (_: string[], onBatch: typeof quotes, onStatus: typeof markLink) => {
          quotes = onBatch
          markLink = onStatus
          return () => {}
        },
        feed: {
          subscribeTrades: (_: unknown, onTrades: typeof trades, onStatus: typeof tradeLink) => {
            trades = onTrades
            tradeLink = onStatus
            return () => {}
          },
        },
      }),
    } as unknown as ReplayScope
    if (sim) {
      const adapter = simAdapter()
      scope.clock.every = (_, fn) => {
        timers.add(fn)
        return () => {
          timers.delete(fn)
        }
      }
      const source = adapter.open(scope.clock)
      scope.resolve = () => source
      scope.sources.list = () => [adapter.info()]
    }
    const paper = createPaper(scope, [sim ? 'sim' : 'binance'], () => true)
    const ledger = createLedger({
      open: () => Promise.resolve(createMemoryPort()),
      now: () => now,
      newId: () => `l${++ids}`,
    })
    await ledger.ready
    const gateway = createGateway({
      ledger,
      storage: { getItem: () => null, setItem: () => {} },
      replay: {
        current: () => null,
        subscribe: () => () => {},
        fidelity: () => 'tick',
        tape: () => () => {},
        bars: () => () => {},
      },
      paper: { feed: paper.feed, rules: paper.rules },
      specFor: () => ({
        ref: PERP,
        kind: 'linear',
        base: 'BTC',
        quote: 'USDT',
        tickSize: '0.1',
        contractSize: '1',
        qtyStep: '0.001',
      }),
      newId: () => `g${++ids}`,
      wallNow: () => now,
      riskPollMs: 0,
    })
    const opened = gateway.openPaperAccount({
      name: '模拟',
      market: 'crypto',
      initialCash: sim ? '1000000' : '10000',
      slippageBps: '0',
    })
    if (!opened.ok) throw new Error(JSON.stringify(opened))
    const account = opened.id!
    const order = (price: string) => ({
      account,
      instrument: PERP,
      side: sim ? side : ('buy' as const),
      type: 'limit' as const,
      qty: '1',
      price,
    })
    const env = {
      gateway,
      account,
      source: sim ? scope.resolve('sim', scope.clock) : null,
      step: () => {
        now += 100
        for (const tick of timers) tick()
      },
      resting: '',
      wait: (ms: number) => (now += ms),
      markLink: (up: boolean) => markLink(up),
      tradeLink: (up: boolean) => tradeLink(up),
      mark: (markPrice: number) =>
        quotes(new Map([[PERP, { last: 95, markPrice, markTime: (now += 1) } as unknown as Quote24h]])),
      trade: (price: number) => {
        now += 1000
        trades([{ id: `t${now}`, time: now, price, amount: 100, side: 'buy' }])
      },
      place: (price: string) => {
        const placed = gateway.place(order(price), 'ui')
        if (!placed.ok) throw new Error(JSON.stringify(placed))
        return placed.id!
      },
      amend: (id: string, price: string) => expect(gateway.amend(id, { price }, 'ui')).toMatchObject({ ok: true }),
      estimate: async (price: string) => {
        const result = await gateway.margin.estimate(order(price))
        if ('ok' in result) throw new Error(JSON.stringify(result))
        return result
      },
      fills: () => ledger.queryAll({ kind: 'trades' }) as Fill[],
    }
    // 挂一张远单，把行情订上；最新价、标记价都是 95
    env.resting = env.place(sim ? firstLimit : '1')
    if (sim) return env
    env.tradeLink(true)
    env.markLink(true)
    env.trade(95)
    env.mark(95)
    return env
  }
  it.each(['首卖', '改卖', '首买'])('SIM1 首笔逐笔前的%s按账户对手价吃单，不按限价成交', async (kind) => {
    const symbol = 'SIM1USDT-PERP.SIM'
    const buy = kind === '首买'
    const env = await setupGateway(symbol, kind === '首卖' ? '10000' : '120000', buy ? 'buy' : 'sell')
    try {
      if (kind === '改卖') env.amend(env.resting, '10000')
      const book = new OrderEventBook()
      env.source!.feed!.subscribeDepth!({ symbol, withOrders: true, paperAccount: env.account }, (u) =>
        book.apply(u.orderEvents!),
      )()
      const price = buy ? book.quote()!.ask : book.quote()!.bid
      for (let i = 0; i < 30 && !env.fills().length; i++) env.step()
      expect(env.fills()[0]).toMatchObject({ orderId: env.resting, liquidity: 'taker', price: String(price) })
    } finally {
      env.gateway.dispose()
    }
  })
  it('SIM1 模拟账户与盘口共用排队，改单重排、重新订阅、部分成交与撤单一致', async () => {
    const symbol = 'SIM1USDT-PERP.SIM'
    const env = await setupGateway(symbol)
    const subscribe = (book: OrderEventBook, account = env.account) =>
      env.source!.feed!.subscribeDepth!({ symbol, withOrders: true, paperAccount: account }, (u) =>
        book.apply(u.orderEvents!),
      )
    const book = new OrderEventBook()
    let stop = subscribe(book)
    try {
      env.step()
      const a = env.resting,
        b = env.place('120000')
      env.step()
      const ids = (book: OrderEventBook) =>
        book
          .restingOrders()
          .filter((o) => o.id.startsWith('P:'))
          .map((o) => o.id.slice(2))
      expect(ids(book)).toEqual([a, b])
      env.amend(a, '120001')
      env.step()
      env.amend(a, '120000')
      env.step()
      expect(ids(book)).toEqual([b, a])
      const other = new OrderEventBook()
      subscribe(other, 'different')()
      expect(ids(other)).toEqual([])
      stop()
      const fresh = new OrderEventBook()
      stop = subscribe(fresh)
      expect(ids(fresh)).toEqual([b, a])
      expect(env.gateway.cancel(b, 'ui')).toMatchObject({ ok: true })
      env.step()
      expect(ids(fresh)).toEqual([a])
      const price = String(fresh.quote()!.ask)
      env.amend(a, price)
      for (let i = 0; i < 200 && !env.fills().length; i++) env.step()
      const fills = env.fills()
      expect(fills[0]).toMatchObject({ orderId: a, price, liquidity: 'maker' })
      expect(Number(fills[0]!.qty)).toBeLessThan(1)
      expect(fresh.remaining('P:' + a)).toBeCloseTo(1 - fills.reduce((sum, row) => sum + Number(row.qty), 0), 10)
      if (fresh.remaining('P:' + a) > 0) expect(env.gateway.cancel(a, 'ui')).toMatchObject({ ok: true })
      const buy = env.gateway.place(
        { account: env.account, instrument: symbol, type: 'market', side: 'buy', qty: '0.001' },
        'ui',
      )
      if (!buy.ok) throw new Error(JSON.stringify(buy))
      for (let i = 0; i < 30 && !env.fills().some((row) => row.orderId === buy.id); i++) env.step()
      expect(env.fills().find((row) => row.orderId === buy.id)).toMatchObject({ liquidity: 'taker', qty: '0.001' })
      expect(fresh.remaining('P:' + a)).toBe(0)
    } finally {
      stop()
      env.gateway.dispose()
    }
  })
  type Env = Awaited<ReturnType<typeof setupGateway>>

  const cases: Record<string, (env: Env) => void> = {
    '两路都断过，只恢复了标记价': (env) => {
      env.tradeLink(false)
      env.markLink(false)
      env.wait(60_000)
      env.markLink(true)
      env.mark(105)
    },
    '逐笔断着，标记价一直在走': (env) => {
      env.tradeLink(false)
      for (const price of [97, 101, 105]) {
        env.wait(3000)
        env.mark(price)
      }
    },
    '两路都重连了，第一笔成交还没来': (env) => {
      env.tradeLink(false)
      env.markLink(false)
      env.wait(60_000)
      env.markLink(true)
      env.tradeLink(true)
      env.mark(105)
    },
  }
  for (const [name, cut] of Object.entries(cases)) {
    it(`${name}：提交的限价单是挂单，首笔 90 按 100 成交、收挂单费，预估跟实单一样`, async () => {
      const env = await setupGateway()
      cut(env)
      const guess = await env.estimate('100')
      env.place('100')
      env.tradeLink(true)
      env.trade(90)
      expect(env.fills()).toMatchObject([{ price: '100', liquidity: 'maker', fees: [{ amount: '0.02' }] }])
      expect(guess.notional).toBe('100')
      expect(guess.fees).toMatchObject([{ amount: '0.02' }])
    })

    it(`${name}：改价到 100 也是挂单；真成交来过以后再提交才按现在的价判`, async () => {
      const env = await setupGateway()
      cut(env)
      env.amend(env.resting, '100')
      env.tradeLink(true)
      env.trade(90)
      expect(env.fills()).toMatchObject([{ price: '100', liquidity: 'maker', fees: [{ amount: '0.02' }] }])
      const guess = await env.estimate('100')
      env.place('100')
      env.trade(90)
      expect(env.fills()[1]).toMatchObject({ price: '90', liquidity: 'taker', fees: [{ amount: '0.045' }] })
      expect(guess.fees).toMatchObject([{ amount: '0.045' }])
    })
  }
})
