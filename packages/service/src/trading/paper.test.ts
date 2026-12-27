// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createGateway } from '@katanaview/execution'
import { createLedger, createMemoryPort, type Trade as Fill } from '@katanaview/ledger'
import type { Quote24h } from '@katanaview/market/instruments'
import type { RawPrint } from '@katanaview/execution/venues'
import { createPaper } from './paper.ts'
import type { ReplayScope } from './venues.ts'

// 模拟盘的 A 股规则接线（#1108）：涨跌停价由实时行情的昨收算，封板判断（sealed）走的是真的 limitPrices，不是桩。
// 主板 10%：昨收 20 元，涨停 22.00、跌停 18.00（规则见 market 包的 rulesFor / limitPrices）。

const STOCK = '605990.XSHG'
/** 等校时那一问一答走完。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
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

describe('没有逐笔、按快照撮合的行情断开过（#3260）', () => {
  const linked = () => {
    let push: (batch: Map<string, Quote24h>) => void = () => {}
    let link: (up: boolean) => void = () => {}
    const scope = {
      clock: { now: () => NOW, every: () => () => {} },
      sources: { list: () => [{ id: 'sim', venues: ['XSHG'] }] },
      resolve: () => ({
        subscribeQuotes: (_: string[], onBatch: typeof push, onStatus: typeof link) => {
          push = onBatch
          link = onStatus
          return () => {}
        },
      }),
    } as unknown as ReplayScope
    const prints: RawPrint[] = []
    createPaper(scope, ['sim'], () => false).feed.tape(STOCK, (batch) => prints.push(...batch))
    return {
      prints,
      link: (up: boolean) => link(up),
      quote: (last: number, quoteTime: number) =>
        push(new Map([[STOCK, { last, prevClose: 20, quoteTime } as unknown as Quote24h]])),
    }
  }

  it('断开以后旧价标成不是现在的；重连后推来的还是断开前那份快照也不算，新的一份才算', () => {
    const env = linked()
    env.link(true)
    env.quote(20, NOW - 9000)
    expect(env.prints.at(-1)).not.toHaveProperty('reference')
    env.link(false)
    expect(env.prints.at(-1)).toMatchObject({ price: 20, reference: true, oldTrades: true })
    env.link(true)
    env.quote(20, NOW - 9000)
    expect(env.prints.at(-1)).toMatchObject({ price: 20, reference: true, oldTrades: true })
    env.quote(21, NOW - 3000)
    expect(env.prints.at(-1)).toMatchObject({ price: 21, time: NOW - 3000 })
    expect(env.prints.at(-1)).not.toHaveProperty('oldTrades')
    // 没断开时同一份快照重复推，照旧
    env.quote(21, NOW - 3000)
    expect(env.prints.at(-1)).not.toHaveProperty('reference')
  })

  it('一份快照都没收到就断开：没有价可推', () => {
    const env = linked()
    env.link(false)
    expect(env.prints).toEqual([])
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
  const setupMark = async (ref = PERP) => {
    let quotes: ((batch: Map<string, Quote24h>) => void) | null = null
    let link: (up: boolean) => void = () => {}
    let tradeLink: (up: boolean) => void = () => {}
    let trades: (batch: { id: string; time: number; price: number; amount: number; side: 'buy' }[]) => void = () => {}
    const stopped: string[] = []
    let clock = NOW
    const scope = {
      clock: { now: () => clock, every: () => () => {} },
      sources: { list: () => [{ id: 'binance', venues: ['BINANCE'] }] },
      resolve: () => ({
        serverTime: () => Promise.resolve(clock),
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
    await settle()
    return {
      seen,
      raws,
      states,
      tradeLink: (up: boolean) => tradeLink(up),
      stop,
      stopped,
      asked: () => quotes !== null,
      now: () => clock,
      /** 不给时间就是现在的一条。 */
      mark: (markPrice?: number, markTime = (clock += 1)) =>
        quotes!(new Map([[ref, { last: 100, markPrice, markTime } as unknown as Quote24h]])),
      link: (up: boolean) => link(up),
      trade: (price: number) => trades([{ id: String(price), time: (clock += 1), price, amount: 1, side: 'buy' }]),
    }
  }

  it('标记价带在逐笔上；没有新成交时标记价动了也推，只当参考价、不撮合；断了先留着，下一笔成交来才退回没有标记价', async () => {
    const env = await setupMark()
    env.mark(99) // 一笔成交都没有：拿行情里的最新价垫着，刚启动也能判强平
    expect(env.seen).toEqual([[100, 99, 'reference']])
    expect(env.raws[0]).toMatchObject({ oldTrades: true, judge: { price: 99, source: 'mark', at: env.now() } })
    env.trade(100)
    env.mark(98)
    env.mark(98) // 价没变、时间是新的：也推，这个价还是现在的
    env.mark(98, env.now()) // 同一条又来一遍不推
    env.mark(undefined) // 这一批没带标记价：沿用上一个
    env.trade(101)
    env.link(false)
    env.trade(102)
    expect(env.seen).toEqual([
      [100, 99, 'reference'],
      [100, 99, 'print'],
      [100, 98, 'reference'],
      [100, 98, 'reference'],
      [101, 98, 'print'],
      [101, 98, 'reference'],
      [102, undefined, 'print'],
    ])
    env.stop()
    expect(env.stopped.sort()).toEqual(['quotes', 'trades'])
  })

  it('成交和标记价都断了才算价停住，留着断开前的标记价；有一样还在走就没停', async () => {
    const env = await setupMark()
    env.tradeLink(true)
    await settle()
    env.trade(100)
    env.mark(98)
    env.tradeLink(false)
    expect(env.states.at(-1)).toBe(true)
    env.link(false)
    expect(env.states.at(-1)).toBe(false)
    expect(env.seen.at(-1)).toEqual([100, 98, 'reference'])
    env.link(true)
    await settle()
    env.mark(98)
    expect(env.states.at(-1)).toBe(true)
    env.link(false)
    env.tradeLink(true)
    await settle()
    expect(env.states.at(-1)).toBe(true)
  })

  it('断线重连：行情里缓存着的旧标记价不算数，等新的一条到了才用', async () => {
    const env = await setupMark()
    env.trade(1000)
    env.mark(1000)
    const old = env.now()
    env.link(false)
    env.link(true)
    await settle()
    env.mark(1000, old)
    env.trade(990)
    expect(env.seen.at(-1)).toEqual([990, undefined, 'print'])
    env.mark(1000, old)
    expect(env.seen.at(-1)).toEqual([990, undefined, 'print'])
    env.mark(991)
    expect(env.seen.at(-1)).toEqual([990, 991, 'reference'])
  })

  it('标记价作废以后还带着它（oldMark），新的一条到了才去掉：算可用保证金要看它', async () => {
    const env = await setupMark()
    env.trade(1000)
    env.mark(980)
    env.link(false)
    env.trade(1000)
    expect(env.raws.at(-1)).toMatchObject({ price: 1000, oldMark: 980 })
    expect(env.raws.at(-1)!.mark).toBeUndefined()
    env.link(true)
    await settle()
    env.trade(1001)
    expect(env.raws.at(-1)).toMatchObject({ oldMark: 980 })
    env.mark(1002)
    expect(env.raws.at(-1)).toMatchObject({ mark: 1002 })
    expect(env.raws.at(-1)!.oldMark).toBeUndefined()
  })

  it('标记价的行情断了、成交还在走：手上那条马上标成停了的（强平不认），下一笔成交才作废', async () => {
    const env = await setupMark()
    env.trade(1000)
    env.mark(980)
    env.link(false)
    expect(env.raws.at(-1)).toMatchObject({ price: 1000, mark: 980, markStopped: true, reference: true })
    env.link(true)
    await settle()
    env.mark(981)
    expect(env.raws.at(-1)).toMatchObject({ mark: 981 })
    expect(env.raws.at(-1)).not.toHaveProperty('markStopped')
  })

  it('现货没有标记价：不订', async () => {
    const env = await setupMark('BTCUSDT.BINANCE')
    env.trade(100)
    expect([env.asked(), env.seen]).toEqual([false, [[100, undefined, 'print']]])
  })
})

describe('最新价和盘口是不是现在的，只看成交逐笔（#3255）：真的行情接线接真的网关', () => {
  const PERP = 'BTCUSDT-PERP.BINANCE'
  /** kept：接着用那份存储，像服务重启。 */
  const setupGateway = async (cash = '10000', kept?: { port: ReturnType<typeof createMemoryPort>; at: number }) => {
    let now = kept?.at ?? NOW
    let ids = kept ? 100_000 : 0
    const port = kept?.port ?? createMemoryPort()
    let quotes: (batch: Map<string, Quote24h>) => void = () => {}
    let markLink: (up: boolean) => void = () => {}
    let tradeLink: (up: boolean) => void = () => {}
    let trades: (batch: object[]) => void = () => {}
    const scope = {
      clock: { now: () => now, every: () => () => {} },
      sources: { list: () => [{ id: 'binance', venues: ['BINANCE'] }] },
      resolve: () => ({
        serverTime: () => Promise.resolve(now),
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
    const paper = createPaper(scope, ['binance'], () => true)
    // 先订一路，把交易所时间校好
    paper.feed.tape(PERP, () => {})
    await settle()
    const ledger = createLedger({
      open: () => Promise.resolve(port),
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
    const old = (ledger.queryAll({ kind: 'accounts' }) as { id: string; source: string }[]).find(
      (item) => item.source === 'paper',
    )
    const opened = old
      ? { ok: true as const, id: old.id }
      : gateway.openPaperAccount({ name: '模拟', market: 'crypto', initialCash: cash, slippageBps: '0' })
    if (!opened.ok) throw new Error(JSON.stringify(opened))
    const account = opened.id!
    const order = (price: string) => ({
      account,
      instrument: PERP,
      side: 'buy' as const,
      type: 'limit' as const,
      qty: '1',
      price,
    })
    const env = {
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
      port,
      now: () => now,
      /** 一批成交：[价, 多少毫秒以前的]。 */
      batch: (...prints: [price: number, ago: number][]) =>
        trades(prints.map(([price, ago]) => ({ id: `b${++ids}`, time: now - ago, price, amount: 1e6, side: 'buy' }))),
      markAt: (markPrice: number, ago: number) =>
        quotes(new Map([[PERP, { last: 1000, markPrice, markTime: now - ago } as unknown as Quote24h]])),
      buy: (qty: string) =>
        expect(gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty }, 'ui')).toMatchObject({
          ok: true,
        }),
      held: () => ledger.derive().positions(account)[0]?.qty,
      forced: () => (ledger.queryAll({ kind: 'orders' }) as { liquidation?: object }[]).filter((o) => o.liquidation),
    }
    if (kept) return env
    // 挂一张远单，把行情订上；最新价、标记价都是 95
    env.resting = env.place('1')
    env.tradeLink(true)
    await settle()
    env.markLink(true)
    await settle()
    env.trade(95)
    // 1000 的账户专测强平：先没有标记价
    if (cash !== '1000') env.mark(95)
    return env
  }
  type Env = Awaited<ReturnType<typeof setupGateway>>

  /** 1000 USDT、20 倍全仓、1000 买了 19 个，强平价 952 附近。 */
  /** 台账落盘是异步的：重启前等它写完。 */
  const saved = () => new Promise((resolve) => setTimeout(resolve, 20))
  const long = async () => {
    const env = await setupGateway('1000')
    env.buy('19')
    env.trade(1000)
    expect(env.held()).toBe('19')
    return env
  }
  describe('强平只认新价（#3260）', () => {
    it('断线重连后补发的旧价不触发，随后的新价没到线：仓位还在', async () => {
      const env = await long()
      env.tradeLink(false)
      env.markLink(false)
      env.wait(60_000)
      env.tradeLink(true)
      await settle()
      env.wait(100)
      env.batch([940, 45_000], [1000, 0])
      expect([env.held(), env.forced()]).toEqual(['19', []])
      env.wait(1000)
      env.batch([940, 0])
      expect([env.held(), env.forced()]).toMatchObject(['0', [{ liquidation: { mark: '940' } }]])
      expect(env.forced()[0]!.liquidation).not.toHaveProperty('gap')
    })
    it('连着的时候乱序、迟到的旧价也不触发', async () => {
      const env = await long()
      env.wait(3000)
      env.batch([1000, 0], [940, 500])
      expect(env.held()).toBe('19')
      env.wait(60_000)
      env.batch([940, 6000])
      expect(env.held()).toBe('19')
    })
    it('缓存着的旧标记价不触发；新的标记价才触发，写明断线期间越过', async () => {
      const env = await long()
      env.markAt(1000, 0)
      env.tradeLink(false)
      env.markLink(false)
      env.wait(60_000)
      env.markLink(true)
      await settle()
      env.wait(100)
      env.markAt(940, 45_000)
      env.markAt(940, 100)
      expect(env.held()).toBe('19')
      env.markAt(940, 50)
      expect([env.held(), env.forced()]).toMatchObject(['0', [{ liquidation: { gap: true, source: 'mark' } }]])
    })
    it.each([[[940, 930]], [[930, 1000]]])('重启后还没有成交，新标记价 %j 就判', async (marks) => {
      const before = await long()
      await saved()
      const env = await setupGateway('1000', { port: before.port, at: before.now() + 60_000 })
      env.tradeLink(true)
      env.markLink(true)
      await settle()
      for (const price of marks) {
        env.wait(3000)
        env.markAt(price, 0)
      }
      expect([env.held(), env.forced()]).toMatchObject(['0', [{ liquidation: { mark: String(marks[0]) } }]])
    })
    it('重启后补发的旧成交、旧标记价都不触发', async () => {
      const before = await long()
      await saved()
      const env = await setupGateway('1000', { port: before.port, at: before.now() + 60_000 })
      env.wait(100)
      env.markAt(940, 45_000)
      env.batch([940, 45_000], [1000, 0])
      expect(env.held()).toBe('19')
    })
  })

  const cases: Record<string, (env: Env) => void | Promise<void>> = {
    '两路都断过，只恢复了标记价': async (env) => {
      env.tradeLink(false)
      env.markLink(false)
      env.wait(60_000)
      env.markLink(true)
      await settle()
      env.mark(105)
    },
    '逐笔断着，标记价一直在走': (env) => {
      env.tradeLink(false)
      for (const price of [97, 101, 105]) {
        env.wait(3000)
        env.mark(price)
      }
    },
    '两路都重连了，第一笔成交还没来': async (env) => {
      env.tradeLink(false)
      env.markLink(false)
      env.wait(60_000)
      env.markLink(true)
      env.tradeLink(true)
      await settle()
      env.mark(105)
    },
  }
  for (const [name, cut] of Object.entries(cases)) {
    it(`${name}：提交的限价单是挂单，首笔 90 按 100 成交、收挂单费，预估跟实单一样`, async () => {
      const env = await setupGateway()
      await cut(env)
      const guess = await env.estimate('100')
      env.place('100')
      env.tradeLink(true)
      await settle()
      env.trade(90)
      expect(env.fills()).toMatchObject([{ price: '100', liquidity: 'maker', fees: [{ amount: '0.02' }] }])
      expect(guess.notional).toBe('100')
      expect(guess.fees).toMatchObject([{ amount: '0.02' }])
    })

    it(`${name}：改价到 100 也是挂单；真成交来过以后再提交才按现在的价判`, async () => {
      const env = await setupGateway()
      await cut(env)
      env.amend(env.resting, '100')
      env.tradeLink(true)
      await settle()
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
