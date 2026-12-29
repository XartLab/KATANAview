// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type Account,
  type InstrumentInput,
  type LedgerPort,
  type Order,
  type Trade,
  createLedger,
  createMemoryPort,
  sellableOfTrades,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { PaperFeed, PaperRules, RawPrint } from './types.ts'

// A 股模拟盘的次日开盘单、今日收盘单、比例滑点、改费率、挂单跨重启（#3044）在网关里的行为：下单经同一条网关，撮合在模拟盘场所，成交写台账。
// 服务的规则在这里按北京时间（UTC+8）模拟：交易日周一至周五，开盘取 9:30、收盘取 15:00（真实的由服务按规则表算，service/src/trading/paper.ts）。

const HOUR = 3_600_000
const DAY = 24 * HOUR
const STOCK = 'A1.XSHG'
const COIN = 'C1USDT.X'
const PERP = 'C1USDT.P'
const SPECS: Record<string, InstrumentInput> = {
  [STOCK]: { ref: STOCK, kind: 'stock', base: 'A1', quote: 'CNY', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  [COIN]: { ref: COIN, kind: 'spot', base: 'C1', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  [PERP]: { ref: PERP, kind: 'linear', base: 'C1', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
}
/** 北京时间的某一刻。 */
const cn = (text: string) => Date.parse(`${text}+08:00`)
const cnDay = (time: number) => new Date(time + 8 * HOUR).toISOString().slice(0, 10)
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() % 6 !== 0

function auction(kind: 'open' | 'close', after: number) {
  for (let at = Date.parse(`${cnDay(after)}T00:00:00Z`); ; at += DAY) {
    const day = new Date(at).toISOString().slice(0, 10)
    if (!weekday(day)) continue
    const moment = cn(`${day}T${kind === 'open' ? '09:30' : '15:00'}:00`)
    if (moment > after) return { day, at: moment, from: cn(`${day}T${kind === 'open' ? '09:15' : '14:57'}:00`) }
  }
}

function phaseAt(time: number) {
  const clock = new Date(time + 8 * HOUR).toISOString().slice(11, 16)
  if (!weekday(cnDay(time))) return 'closed' as const
  if (clock >= '09:15' && clock < '09:30') return 'open_auction' as const
  if ((clock >= '09:30' && clock < '11:30') || (clock >= '13:00' && clock < '14:57')) return 'continuous' as const
  if (clock >= '11:30' && clock < '13:00') return 'break' as const
  if (clock >= '14:57' && clock < '15:00') return 'close_auction' as const
  return 'closed' as const
}

/** existing：同一份台账存储（服务重启：新起一个台账与网关，读回存下的记录）与同一个时钟。 */
async function setup(
  start: number,
  existing?: { port: LedgerPort; clock: { now: number } },
  settlement: 'T+0' | 'T+1' = 'T+1',
) {
  let counter = existing ? 1000 : 0
  const clock = existing?.clock ?? { now: start }
  const tapes = new Map<string, Set<(prints: RawPrint[]) => void>>()
  const feed: PaperFeed = {
    now: () => clock.now,
    tape: (instrument, onPrints) => {
      const set = tapes.get(instrument) ?? new Set()
      set.add(onPrints)
      tapes.set(instrument, set)
      return () => void set.delete(onPrints)
    },
  }
  const limits = { up: 11, down: 9 }
  const rules: PaperRules = {
    market: (instrument) =>
      instrument === STOCK ? 'ashare' : instrument === COIN || instrument === PERP ? 'crypto' : null,
    ashare: ({ held, fills, reserved, now }) => {
      const { sellable } = sellableOfTrades(fills, reserved, {
        settlement,
        today: cnDay(now),
        tradeDateOf: cnDay,
      })
      return {
        ok: true,
        context: {
          lot: { min: 100, step: 100 },
          tickSize: '0.01',
          phase: phaseAt(now),
          settlement,
          limits: { up: String(limits.up), down: String(limits.down) },
          held: String(held),
          reserved,
          sellable,
        },
      }
    },
    settled: (_instrument, at, fills) => ({
      qty: sellableOfTrades(fills, '0', { settlement: 'T+1', today: cnDay(at), tradeDateOf: cnDay }).sellable,
      day: cnDay(at),
    }),
    sealed: (instrument, price) =>
      instrument !== STOCK ? null : price >= limits.up ? 'up' : price <= limits.down ? 'down' : null,
    limits: (instrument) => (instrument === STOCK ? { ...limits } : null),
    auction: (instrument, kind, after) => (instrument === STOCK ? auction(kind, after) : null),
  }
  const port = existing?.port ?? createMemoryPort()
  const ledger = createLedger({ open: () => Promise.resolve(port), now: () => clock.now, newId: () => `l${++counter}` })
  await ledger.ready
  const memory = new Map<string, string>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    paper: { feed, rules },
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++counter}`,
    wallNow: () => clock.now,
    riskPollMs: 0,
  })
  /** 一笔行情：先把时钟拨到 time。 */
  /** 同一批推来的几笔。 */
  const batch = (instrument: string, prices: number[], time: number, amount = 9) => {
    clock.now = time
    const raws = prices.map((price, i): RawPrint => ({
      id: `b${time + i}`,
      time: time + i,
      price,
      amount,
      side: 'unknown',
      bid: price,
      ask: price,
    }))
    for (const listener of tapes.get(instrument) ?? []) listener(raws)
  }
  const print = (instrument: string, price: number, time: number, amount = 1e12) => {
    clock.now = time
    const raw: RawPrint = { id: `p${time}`, time, price, amount, side: 'unknown', bid: price, ask: price }
    for (const listener of tapes.get(instrument) ?? []) listener([raw])
  }
  const open = (market: 'ashare' | 'crypto', extra: Record<string, string> = {}) => {
    const opened = gateway.openPaperAccount({ name: '模拟', market, initialCash: '100000', ...extra })
    if (!opened.ok) throw new Error(why(opened))
    return opened.id!
  }
  return {
    ledger,
    port,
    clock,
    gateway,
    print,
    batch,
    open,
    limits,
    at: (time: number) => {
      clock.now = time
    },
    trades: () => ledger.query({ kind: 'trades' }) as Trade[],
    orders: () => ledger.query({ kind: 'orders' }) as Order[],
    account: (id: string) => (ledger.query({ kind: 'accounts' }) as Account[]).find((a) => a.id === id)!,
  }
}

const auctionOrder = (account: string, side: 'buy' | 'sell', qty: string, tif: 'at_open' | 'at_close') => ({
  account,
  instrument: STOCK,
  side,
  type: 'market' as const,
  qty,
  tif,
})

describe('次日开盘单', () => {
  it('晚上下单：开盘前的行情不成交，9:30 那一笔按集合竞价价加滑点成交，成交写明按开盘集合竞价、滑点前的价', async () => {
    const env = await setup(cn('2026-12-21T20:00:00'))
    const account = env.open('ashare')
    env.print(STOCK, 10, cn('2026-12-21T20:00:01'))
    const placed = env.gateway.place(auctionOrder(account, 'buy', '1000', 'at_open'), 'ui')
    expect(placed.ok, placed.ok ? '' : why(placed)).toBe(true)
    env.print(STOCK, 10, cn('2026-12-22T09:29:59'))
    expect(env.trades()).toHaveLength(0)
    env.print(STOCK, 10, cn('2026-12-22T09:29:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 10.2, cn('2026-12-22T09:30:01'))
    const [trade] = env.trades()
    // 默认滑点 5 bps：10.2 × 1.0005 = 10.2051 → 按 0.01 取整 10.21
    expect(trade).toMatchObject({ side: 'buy', qty: '1000', price: '10.21' })
    expect(trade!.pricing).toEqual({ basis: 'open_auction', raw: '10.2', slippageBps: '5' })
    expect(env.orders()[0]).toMatchObject({ state: 'filled', tif: 'at_open' })
  })

  it('一字涨停：不成交、顺延到下一交易日开盘并在过程里记一步；第二天开盘没封板就成交', async () => {
    const env = await setup(cn('2026-12-21T20:00:00'))
    const account = env.open('ashare', { slippageBps: '0' })
    env.print(STOCK, 10, cn('2026-12-21T20:00:01'))
    expect(env.gateway.place(auctionOrder(account, 'buy', '500', 'at_open'), 'ui').ok).toBe(true)
    env.print(STOCK, 10, cn('2026-12-22T09:29:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 11, cn('2026-12-22T09:30:01'))
    expect(env.trades()).toHaveLength(0)
    const order = env.orders()[0]!
    expect(order.state).toBe('working')
    expect(order.comment).toContain('封在涨停价，买单排队不成交，顺延到下一交易日开盘（第 1/3 次）')
    expect(order.events?.filter((event) => event.kind === 'deferred')).toHaveLength(1)
    // 同一天盘中再碰到不算：等的是下一交易日开盘
    env.print(STOCK, 10.5, cn('2026-12-22T10:00:00'))
    expect(env.trades()).toHaveLength(0)
    env.limits.up = 12.1
    env.print(STOCK, 10, cn('2026-12-23T09:29:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 11.5, cn('2026-12-23T09:30:02'))
    expect(env.trades()[0]).toMatchObject({ price: '11.5', qty: '500' })
  })

  it('连续一字涨停：顺延三次后第四天过期并写原因', async () => {
    const env = await setup(cn('2026-12-21T20:00:00'))
    const account = env.open('ashare', { slippageBps: '0' })
    env.print(STOCK, 10, cn('2026-12-21T20:00:01'))
    env.gateway.place(auctionOrder(account, 'buy', '300', 'at_open'), 'ui')
    for (const day of ['22', '23', '24', '25']) {
      env.print(STOCK, 10, cn(`2026-12-${day}T09:25:00`))
      env.print(STOCK, 11, cn(`2026-12-${day}T09:30:01`))
    }
    const order = env.orders()[0]!
    expect(order.state).toBe('expired')
    expect(order.comment).toBe('2026-12-25 开盘集合竞价价 11 仍封在涨停价，已顺延 3 个交易日，过期')
    expect(env.trades()).toHaveLength(0)
  })

  it('今天买的，次日开盘单当天就能卖（按开盘那天判 T+1）；成交收印花税', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const account = env.open('ashare', { slippageBps: '0' })
    env.print(STOCK, 10, cn('2026-12-22T10:00:01'))
    expect(env.gateway.place({ account, instrument: STOCK, side: 'buy', type: 'market', qty: '1000' }, 'ui').ok).toBe(
      true,
    )
    env.print(STOCK, 10, cn('2026-12-22T10:00:02'))
    const sameDay = env.gateway.place({ account, instrument: STOCK, side: 'sell', type: 'market', qty: '1000' }, 'ui')
    expect(sameDay.ok).toBe(false)
    const nextOpen = env.gateway.place(auctionOrder(account, 'sell', '500', 'at_open'), 'ui')
    expect(nextOpen.ok, nextOpen.ok ? '' : why(nextOpen)).toBe(true)
    if (!nextOpen.ok) throw new Error(why(nextOpen))
    expect(env.gateway.amend(nextOpen.id!, { qty: '1000' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.amend(nextOpen.id!, { qty: '1100' }, 'ui')).toMatchObject({ ok: false, rule: 'ashare.t1' })
    env.print(STOCK, 10, cn('2026-12-23T09:29:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 10.4, cn('2026-12-23T09:30:01'))
    const sold = env.trades().find((trade) => trade.side === 'sell')!
    expect(sold).toMatchObject({ price: '10.4', qty: '1000' })
    expect(sold.fees.map((fee) => fee.kind)).toContain('tax')
  })
})

describe('今日收盘单', () => {
  it('盘中下单，15:00 那一笔按收盘集合竞价价成交；收盘封涨停就转次日开盘', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const account = env.open('ashare', { slippageBps: '0' })
    env.print(STOCK, 10, cn('2026-12-22T10:00:01'))
    expect(env.gateway.place(auctionOrder(account, 'buy', '200', 'at_close'), 'ui').ok).toBe(true)
    env.print(STOCK, 10.3, cn('2026-12-22T14:59:59'))
    expect(env.trades()).toHaveLength(0)
    env.print(STOCK, 10, cn('2026-12-22T14:59:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 10.35, cn('2026-12-22T15:00:01'))
    expect(env.trades()[0]).toMatchObject({ price: '10.35', pricing: { basis: 'close_auction', raw: '10.35' } })

    expect(env.gateway.place(auctionOrder(account, 'buy', '100', 'at_close'), 'ui').ok).toBe(false)
    env.print(STOCK, 10.4, cn('2026-12-23T10:00:00'))
    expect(env.gateway.place(auctionOrder(account, 'buy', '100', 'at_close'), 'ui').ok).toBe(true)
    env.print(STOCK, 10, cn('2026-12-23T14:59:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 11, cn('2026-12-23T15:00:01'))
    expect(env.trades()).toHaveLength(1)
    env.limits.up = 12.1
    env.print(STOCK, 10, cn('2026-12-24T09:29:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 11.2, cn('2026-12-24T09:30:01'))
    expect(env.trades()[1]).toMatchObject({ price: '11.2', pricing: { basis: 'open_auction' } })
  })

  it('收盘时钱不够：过期并写要多少、可用多少', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const account = env.open('ashare', { slippageBps: '0' })
    env.print(STOCK, 10, cn('2026-12-22T10:00:01'))
    expect(env.gateway.place(auctionOrder(account, 'buy', '9900', 'at_close'), 'ui').ok).toBe(true)
    env.print(STOCK, 10, cn('2026-12-22T14:59:58')) // 集合竞价期间也在收行情（行情每秒一笔）
    env.print(STOCK, 10.2, cn('2026-12-22T15:00:01'))
    const order = env.orders()[0]!
    expect(order.state).toBe('expired')
    expect(order.comment).toMatch(/收盘集合竞价成交要 101006\.25（含费用与滑点），可用资金只有 100000\.00，过期/)
  })
})

describe('集合竞价单的下单校验', () => {
  it('加密账户、限价单、带止盈止损的都拒', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const coin = env.open('crypto')
    env.print(COIN, 100, cn('2026-12-22T10:00:01'))
    const crypto = env.gateway.place(
      { account: coin, instrument: COIN, side: 'buy', type: 'market', qty: '1', tif: 'at_open' },
      'ui',
    )
    expect(crypto.ok).toBe(false)
    const ashare = env.open('ashare')
    env.print(STOCK, 10, cn('2026-12-22T10:00:02'))
    const limit = env.gateway.place(
      { ...auctionOrder(ashare, 'buy', '100', 'at_open'), type: 'limit', price: '10' },
      'ui',
    )
    expect(limit.ok).toBe(false)
    const bracket = env.gateway.place({ ...auctionOrder(ashare, 'buy', '100', 'at_open'), stopLoss: '9.5' }, 'ui')
    expect(bracket.ok).toBe(false)
  })
})

describe('比例滑点与改费率', () => {
  it('市价单按最新价加滑点、不越过涨停价；限价单不加滑点；改了滑点只影响之后的成交', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const account = env.open('ashare', { slippageBps: '100' })
    env.print(STOCK, 10.95, cn('2026-12-22T10:00:01'))
    env.gateway.place({ account, instrument: STOCK, side: 'buy', type: 'market', qty: '100' }, 'ui')
    env.print(STOCK, 10.95, cn('2026-12-22T10:00:02'))
    // 10.95 × 1.01 = 11.0595，封顶在涨停价 11
    expect(env.trades()[0]).toMatchObject({ price: '11', pricing: { basis: 'last', raw: '10.95', slippageBps: '100' } })
    env.gateway.place({ account, instrument: STOCK, side: 'buy', type: 'limit', qty: '100', price: '10.5' }, 'ui')
    env.print(STOCK, 10.4, cn('2026-12-22T10:00:03'))
    expect(env.trades()[1]).toMatchObject({ price: '10.5', pricing: { basis: 'limit', raw: '10.5' } })

    expect(env.gateway.updatePaperSettings(account, { slippageBps: '201' }).ok).toBe(false)
    const changed = env.gateway.updatePaperSettings(account, { slippageBps: '0', commissionRate: '0.0003' })
    expect(changed.ok, changed.ok ? '' : why(changed)).toBe(true)
    expect(env.account(account).paper).toMatchObject({ slippageBps: '0', commissionRate: '0.0003' })
    env.gateway.place({ account, instrument: STOCK, side: 'buy', type: 'market', qty: '100' }, 'ui')
    env.print(STOCK, 10.6, cn('2026-12-22T10:00:04'))
    expect(env.trades()[2]).toMatchObject({ price: '10.6' })
    // 旧成交的价与费用不重算
    expect(env.trades()[0]).toMatchObject({ price: '11' })
  })
})

describe('挂单跨重启', () => {
  it('服务重启后次日开盘单接回场所，开盘照常成交；重启时已经错过开盘的过期并写原因', async () => {
    const first = await setup(cn('2026-12-21T20:00:00'))
    const account = first.open('ashare', { slippageBps: '0' })
    first.print(STOCK, 10, cn('2026-12-21T20:00:01'))
    first.gateway.place(auctionOrder(account, 'buy', '100', 'at_open'), 'ui')
    first.gateway.place(auctionOrder(account, 'buy', '200', 'at_open'), 'ui')
    first.gateway.dispose()
    await first.ledger.flush()

    // 夜里重启：两张都接回
    first.at(cn('2026-12-21T23:00:00'))
    const second = await setup(0, { port: first.port, clock: first.clock })
    expect(second.orders().filter((order) => order.state === 'working')).toHaveLength(2)
    second.print(STOCK, 10, cn('2026-12-21T23:00:01'))
    // 撤一张，留一张过夜
    const [keep, drop] = second.orders()
    expect(second.gateway.cancel(drop!.id, 'ui').ok).toBe(true)
    second.gateway.dispose()
    await second.ledger.flush()

    // 第二天 10:00 才起来：开盘已经过了，没有那一刻的价
    second.at(cn('2026-12-22T10:00:00'))
    const third = await setup(0, { port: first.port, clock: first.clock })
    const missed = third.orders().find((order) => order.id === keep!.id)!
    expect(missed.state).toBe('expired')
    expect(missed.comment).toContain('没收到 2026-12-22 开盘集合竞价那一刻的行情')
  })

  it('重启后接回的单照常在开盘成交', async () => {
    const first = await setup(cn('2026-12-21T20:00:00'))
    const account = first.open('ashare', { slippageBps: '0' })
    first.print(STOCK, 10, cn('2026-12-21T20:00:01'))
    first.gateway.place(auctionOrder(account, 'buy', '100', 'at_open'), 'ui')
    first.gateway.dispose()
    await first.ledger.flush()
    first.at(cn('2026-12-22T08:00:00'))
    const second = await setup(0, { port: first.port, clock: first.clock })
    second.print(STOCK, 10, cn('2026-12-22T09:29:00'))
    second.print(STOCK, 10.1, cn('2026-12-22T09:30:02'))
    expect(second.trades()).toHaveLength(1)
    expect(second.trades()[0]).toMatchObject({ price: '10.1' })
  })
})

describe('评审补的三条（#3047 Codex）', () => {
  it('同一笔开盘行情里几张买单：后面的单按扣掉前面实际成交额与费用以后的钱核，不超买', async () => {
    // Codex 的例子：余额 10 万、滑点 200 bp、参考价 10、两张各 4600 股的次日开盘买单；开盘 10.70（涨停 11），都按 10.91 成交就超出资金
    const env = await setup(cn('2026-12-21T20:00:00'))
    const account = env.open('ashare', { slippageBps: '200' })
    env.print(STOCK, 10, cn('2026-12-21T20:00:01'))
    expect(env.gateway.place(auctionOrder(account, 'buy', '4600', 'at_open'), 'ui').ok).toBe(true)
    expect(env.gateway.place(auctionOrder(account, 'buy', '4600', 'at_open'), 'ui').ok).toBe(true)
    env.print(STOCK, 10, cn('2026-12-22T09:29:59'))
    env.print(STOCK, 10.7, cn('2026-12-22T09:30:01'))
    const spent = env
      .trades()
      .reduce(
        (sum, trade) =>
          sum + Number(trade.price) * Number(trade.qty) + trade.fees.reduce((s, f) => s + Number(f.amount), 0),
        0,
      )
    expect(env.trades()).toHaveLength(1)
    expect(spent).toBeLessThanOrEqual(100000)
    expect(env.orders().find((order) => order.state === 'expired')?.comment).toContain('可用资金只有')
  })

  it('行情在集合竞价之前断了、过了那一刻才恢复：恢复后的第一笔不当成集合竞价价，过期并写原因', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const account = env.open('ashare', { slippageBps: '0' })
    env.print(STOCK, 10, cn('2026-12-22T10:00:01'))
    expect(env.gateway.place(auctionOrder(account, 'buy', '100', 'at_close'), 'ui').ok).toBe(true)
    // 最后一笔 14:50，下一笔已经是第二天 10:00
    env.print(STOCK, 10.1, cn('2026-12-22T14:50:00'))
    env.print(STOCK, 10.6, cn('2026-12-23T10:00:00'))
    expect(env.trades()).toHaveLength(0)
    const order = env.orders()[0]!
    expect(order.state).toBe('expired')
    expect(order.comment).toContain('没收到 2026-12-22 收盘集合竞价那一刻的行情')
  })

  it('收盘集合竞价期间看到过行情，但越过 15:00 以后隔了太久才来一笔：同样过期', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const account = env.open('ashare', { slippageBps: '0' })
    env.print(STOCK, 10, cn('2026-12-22T10:00:01'))
    env.gateway.place(auctionOrder(account, 'buy', '100', 'at_close'), 'ui')
    env.print(STOCK, 10.1, cn('2026-12-22T14:58:00'))
    env.print(STOCK, 10.6, cn('2026-12-22T15:20:00'))
    expect(env.trades()).toHaveLength(0)
    expect(env.orders()[0]!.state).toBe('expired')
  })

  it('服务重启后，只减仓的挂单仍按只减仓撮合：仓位已经平掉时撤单，不开出反向仓位', async () => {
    const first = await setup(cn('2026-12-22T10:00:00'))
    const account = first.open('crypto', { slippageBps: '0' })
    first.print(PERP, 100, cn('2026-12-22T10:00:01'))
    expect(first.gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui').ok).toBe(
      true,
    )
    first.print(PERP, 100, cn('2026-12-22T10:00:02'))
    const reduce = first.gateway.place(
      { account, instrument: PERP, side: 'sell', type: 'limit', qty: '1', price: '110', reduceOnly: true },
      'ui',
    )
    expect(reduce.ok, reduce.ok ? '' : why(reduce)).toBe(true)
    first.gateway.dispose()
    await first.ledger.flush()

    first.at(cn('2026-12-22T11:00:00'))
    const second = await setup(0, { port: first.port, clock: first.clock })
    second.print(PERP, 100, cn('2026-12-22T11:00:01'))
    // 用另一张市价单把仓位平掉，再让价格碰到原来的限价
    const flat = second.gateway.place({ account, instrument: PERP, side: 'sell', type: 'market', qty: '1' }, 'ui')
    expect(flat.ok, flat.ok ? '' : why(flat)).toBe(true)
    second.print(PERP, 100, cn('2026-12-22T11:00:02'))
    second.print(PERP, 111, cn('2026-12-22T11:00:03'))
    const net = second.trades().reduce((sum, trade) => sum + (trade.side === 'buy' ? 1 : -1) * Number(trade.qty), 0)
    expect(net).toBe(0)
    expect(second.orders().find((order) => order.price === '110')?.state).toBe('canceled')
  })
  // 开 1 张多单，挂好止损以后重启一次；返回重启后的那一套
  type Env = Awaited<ReturnType<typeof setup>>
  async function restartWith(arrange: (env: Env, account: string) => void, withStop = false) {
    const first = await setup(cn('2026-12-22T10:00:00'))
    const account = first.open('crypto', { slippageBps: '0' })
    first.print(PERP, 100, cn('2026-12-22T10:00:01'))
    const opened = first.gateway.place(
      { account, instrument: PERP, side: 'buy', type: 'market', qty: '1', ...(withStop ? { stopLoss: '90' } : {}) },
      'ui',
    )
    expect(opened.ok, opened.ok ? '' : why(opened)).toBe(true)
    first.print(PERP, 100, cn('2026-12-22T10:00:02'))
    arrange(first, account)
    first.gateway.dispose()
    await first.ledger.flush()
    first.at(cn('2026-12-22T11:00:00'))
    const second = await setup(0, { port: first.port, clock: first.clock })
    second.print(PERP, 100, cn('2026-12-22T11:00:01'))
    const net = () =>
      second.trades().reduce((sum, trade) => sum + (trade.side === 'buy' ? 1 : -1) * Number(trade.qty), 0)
    const stop = () => second.orders().find((order) => order.type === 'stop')
    return { second, account, net, stop }
  }
  const protect = (env: Env, account: string, stopLoss: string) => {
    const set = env.gateway.setProtection(account, PERP, { stopLoss }, 'ui')
    expect(set.ok, set.ok ? '' : why(set)).toBe(true)
  }

  it('重启后，开仓时带的止损还在，到价平仓', async () => {
    const { second, net, stop } = await restartWith(() => {}, true)
    expect(stop()?.state).toBe('working')
    second.print(PERP, 89, cn('2026-12-22T11:00:02'))
    second.print(PERP, 89, cn('2026-12-22T11:00:03'))
    expect(net()).toBe(0)
  })

  it('重启后，给已有持仓补设的止损还在，到价平仓', async () => {
    const { second, net, stop } = await restartWith((env, account) => protect(env, account, '90'))
    expect(stop()).toMatchObject({ state: 'working', reduceOnly: true })
    second.print(PERP, 89, cn('2026-12-22T11:00:02'))
    second.print(PERP, 89, cn('2026-12-22T11:00:03'))
    expect(net()).toBe(0)
  })

  it('重启后，拖动改过的止损按新价还在；仓位先平掉时它撤掉，不开反向仓', async () => {
    const { second, account, net, stop } = await restartWith((env, id) => {
      protect(env, id, '90')
      protect(env, id, '95')
    })
    expect(stop()).toMatchObject({ state: 'working', stopPrice: '95' })
    expect(second.gateway.close(account, PERP, 'ui').ok).toBe(true)
    second.print(PERP, 100, cn('2026-12-22T11:00:02'))
    second.print(PERP, 94, cn('2026-12-22T11:00:03'))
    second.print(PERP, 94, cn('2026-12-22T11:00:04'))
    expect(net()).toBe(0)
    expect(stop()?.state).toBe('canceled')
  })

  it('部分成交的限价止盈重启后不当成已触发：市价平掉剩下的，不被误撤', async () => {
    const { second, account, net } = await restartWith((env, id) => {
      expect(env.gateway.place({ account: id, instrument: PERP, side: 'buy', type: 'market', qty: '2' }, 'ui').ok).toBe(
        true,
      )
      env.print(PERP, 100, cn('2026-12-22T10:00:03'))
      expect(env.gateway.setProtection(id, PERP, { takeProfit: '110', stopLoss: '90' }, 'ui').ok).toBe(true)
      env.print(PERP, 111, cn('2026-12-22T10:00:04'), 1)
    })
    expect(net()).toBe(2)
    const closed = second.gateway.close(account, PERP, 'ui')
    expect(closed.ok, closed.ok ? '' : why(closed)).toBe(true)
    second.print(PERP, 100, cn('2026-12-22T11:00:02'), 9)
    expect(net()).toBe(0)
    expect(second.orders().filter((order) => order.state === 'working' || order.state === 'partial')).toEqual([])
  })

  it('反手成交之前撤掉：原来的止损还在；反手那一笔同时打到止损价，也只反手一次', async () => {
    const { second, account, net, stop } = await restartWith((env, id) => protect(env, id, '90'))
    const first = second.gateway.reverse(account, PERP, 'ui')
    expect(first.ok, first.ok ? '' : why(first)).toBe(true)
    expect(second.gateway.cancel(first.ok ? first.id! : '', 'ui').ok).toBe(true)
    expect(stop()?.state).toBe('working')
    expect(second.gateway.reverse(account, PERP, 'ui').ok).toBe(true)
    second.print(PERP, 89, cn('2026-12-22T11:00:02'))
    second.print(PERP, 89, cn('2026-12-22T11:00:03'))
    expect(net()).toBe(-1)
    expect(stop()?.state).toBe('canceled')
  })

  it('反手和打到止损价的成交在同一批里：止损不再卖一次', async () => {
    const { second, account, net } = await restartWith((env, id) => protect(env, id, '90'))
    expect(second.gateway.reverse(account, PERP, 'ui').ok).toBe(true)
    second.batch(PERP, [100, 89], cn('2026-12-22T11:00:02'))
    expect(net()).toBe(-1)
  })

  it('旧单：没有只减仓字段的保护单按备注接回；认不出来历的止损撤掉，写明原因', async () => {
    const old = (env: Env, account: string, comment: string) => {
      const added = env.ledger.claimAdapter('old')({
        type: 'order.add',
        account,
        orders: [
          {
            instrument: PERP,
            side: 'sell',
            type: 'stop',
            qty: '1',
            stopPrice: '90',
            state: 'working',
            createdAt: env.clock.now,
            comment,
          },
        ],
      })
      expect(added).toMatchObject({ ok: true })
    }
    const known = await restartWith((env, account) => old(env, account, '保护单：止损'))
    expect(known.stop()?.state).toBe('working')
    known.second.print(PERP, 89, cn('2026-12-22T11:00:02'))
    known.second.print(PERP, 89, cn('2026-12-22T11:00:03'))
    expect(known.net()).toBe(0)
    const unknown = await restartWith((env, account) => old(env, account, ''))
    expect(unknown.stop()).toMatchObject({ state: 'canceled', comment: expect.stringMatching(/^服务重启后/) })
    expect(unknown.net()).toBe(1)
  })

  it('服务重启后，持仓的单张止损、随单的止盈止损都接着撮合，触发后不超过仓位', async () => {
    const first = await setup(cn('2026-12-22T10:00:00'))
    const open = (order: Record<string, unknown>, protection?: { stopLoss: string }) => {
      const account = first.open('crypto', { slippageBps: '0' })
      first.print(PERP, 100, first.clock.now + 1000)
      const placed = first.gateway.place(
        { account, instrument: PERP, side: 'buy', type: 'market', qty: '2', ...order },
        'ui',
      )
      expect(placed.ok, placed.ok ? '' : why(placed)).toBe(true)
      first.print(PERP, 100, first.clock.now + 1000)
      if (protection) expect(first.gateway.setProtection(account, PERP, protection, 'ui')).toMatchObject({ ok: true })
      return account
    }
    const accounts = [open({}, { stopLoss: '95' }), open({ takeProfit: '110', stopLoss: '95' })]
    first.gateway.dispose()
    await first.ledger.flush()
    const second = await setup(0, { port: first.port, clock: first.clock })
    for (const account of accounts)
      expect(
        second.gateway.place({ account, instrument: PERP, side: 'sell', type: 'market', qty: '1' }, 'ui'),
      ).toMatchObject({ ok: true })
    second.print(PERP, 100, first.clock.now + 1000)
    second.print(PERP, 93, first.clock.now + 1000)
    for (const account of accounts)
      expect(
        second.ledger
          .derive()
          .positions(account)
          .filter((row) => Number(row.qty) !== 0),
      ).toEqual([])
  })

  /** 隔日可卖的持仓，成本 10，手挂一张等量的卖出止损。 */
  async function heldWithStop(instrument: string, qty: string, stopPrice: string, reduceOnly = false) {
    const env = await setup(cn('2026-12-21T10:00:00'))
    const account = env.open(instrument === STOCK ? 'ashare' : 'crypto', { slippageBps: '0' })
    const place = (order: Record<string, unknown>) => {
      const placed = env.gateway.place({ account, instrument, side: 'sell', type: 'market', qty, ...order }, 'ui')
      expect(placed.ok, placed.ok ? '' : why(placed)).toBe(true)
      return placed.ok ? placed.id! : ''
    }
    env.print(instrument, 10, cn('2026-12-21T10:00:01'))
    place({ side: 'buy' })
    env.print(instrument, 10, cn('2026-12-21T10:00:02'))
    env.print(instrument, 10, cn('2026-12-22T10:00:00'))
    const stop = place({ type: 'stop', stopPrice, reduceOnly })
    const state = (id: string) => env.orders().find((order) => order.id === id)?.state
    const net = () => env.trades().reduce((sum, row) => sum + (row.side === 'buy' ? 1 : -1) * Number(row.qty), 0)
    return { env, account, place, stop, state, net }
  }

  it('交易锁着、止损占满时照样能部分平仓；今天买的、被限价卖单占住的仍被拒（#3488）', async () => {
    const { env, account, place, stop, state, net } = await heldWithStop(STOCK, '200', '9.5')
    const reduce = (qty: string) =>
      env.gateway.place({ account, instrument: STOCK, side: 'sell', type: 'market', qty, reduceOnly: true }, 'ui')
    env.gateway.setLocked(true)
    expect(reduce('100').ok).toBe(true)
    env.print(STOCK, 10, cn('2026-12-22T10:00:01'))
    expect(net()).toBe(100)
    expect(state(stop)).toBe('working')
    env.gateway.setLocked(false)
    place({ side: 'buy', qty: '100' })
    env.print(STOCK, 10, cn('2026-12-22T10:00:02'))
    expect(net()).toBe(200)
    expect(reduce('200').ok).toBe(false)
    expect(env.gateway.cancel(stop, 'ui').ok).toBe(true)
    place({ type: 'limit', price: '10.5', qty: '100' })
    expect(reduce('100').ok).toBe(false)
  })

  it.each([STOCK, COIN])('%s 平仓不先撤手挂的止损；部分成交后撤掉平仓单，止损护住余仓，不超卖', async (instrument) => {
    const { env, account, stop, state, net } = await heldWithStop(instrument, '200', '9.5')
    const closed = env.gateway.close(account, instrument, 'ui')
    expect(closed.ok, closed.ok ? '' : why(closed)).toBe(true)
    expect(state(stop)).toBe('working')
    env.print(instrument, 9.9, cn('2026-12-22T10:00:01'), 100)
    expect(net()).toBe(100)
    expect(env.gateway.cancel(closed.ok ? closed.id! : '', 'ui').ok).toBe(true)
    expect(state(stop)).toBe('working')
    env.batch(instrument, [9.2, 9.2, 9.2], cn('2026-12-22T10:00:02'), 60)
    env.print(instrument, 9.2, cn('2026-12-22T10:00:03'))
    expect(net()).toBe(0)
    expect(['filled', 'canceled']).toContain(state(stop))
  })

  it.each([
    [STOCK, 9.9],
    [STOCK, 9.2],
    [COIN, 9.9],
    [COIN, 9.2],
  ])('%s 平仓那一笔的价 %s：仓位归零，手挂的止损收掉，同时打到止损价也不超卖', async (instrument, price) => {
    const { env, account, net } = await heldWithStop(instrument, '200', '9.5')
    expect(env.gateway.close(account, instrument, 'ui').ok).toBe(true)
    env.print(instrument, price, cn('2026-12-22T10:00:01'))
    expect(net()).toBe(0)
    env.print(instrument, price, cn('2026-12-22T10:00:02'))
    expect(net()).toBe(0)
    expect(env.orders().filter((order) => order.state === 'working' || order.state === 'partial')).toEqual([])
  })

  it('15:00 止损和只减仓的收盘竞价单同时成交：一共只卖 100 股', async () => {
    const { env, place, net } = await heldWithStop(STOCK, '100', '9.8', true)
    place({ tif: 'at_close', reduceOnly: true })
    env.print(STOCK, 10, cn('2026-12-22T14:59:58'))
    env.print(STOCK, 9.6, cn('2026-12-22T15:00:00'))
    env.print(STOCK, 9.6, cn('2026-12-22T15:00:01'))
    expect(net()).toBe(0)
    expect(env.trades()).toHaveLength(2)
    expect(env.orders().filter((order) => order.state === 'working' || order.state === 'partial')).toEqual([])
  })

  it.each([
    ['早就成交完', false],
    ['跟收盘那一笔在同一批里先成交', true],
  ])('止损%s：收盘竞价单没有可减的仓位，撤掉', async (_name, together) => {
    const { env, place, net, state } = await heldWithStop(STOCK, '100', '9.8', true)
    const auctionId = place({ tif: 'at_close', reduceOnly: true })
    if (together) {
      env.print(STOCK, 10, cn('2026-12-22T14:59:58'))
      env.batch(STOCK, [9.6, 9.6], cn('2026-12-22T15:00:00') - 1, 100)
    } else {
      env.print(STOCK, 9.6, cn('2026-12-22T14:30:00'))
      env.print(STOCK, 9.6, cn('2026-12-22T14:59:58'))
      env.print(STOCK, 9.6, cn('2026-12-22T15:00:00'))
    }
    expect(net()).toBe(0)
    expect(env.trades()).toHaveLength(2)
    expect(state(auctionId)).toBe('canceled')
  })

  it('止损先卖掉一部分：收盘竞价单只卖剩下的', async () => {
    const { env, place, net, state } = await heldWithStop(STOCK, '200', '9.8', true)
    const auctionId = place({ tif: 'at_close', reduceOnly: true })
    env.print(STOCK, 9.8, cn('2026-12-22T14:30:00'), 100)
    expect(net()).toBe(100)
    env.print(STOCK, 9.9, cn('2026-12-22T14:59:58'), 0)
    env.print(STOCK, 9.6, cn('2026-12-22T15:00:00'))
    expect(net()).toBe(0)
    expect(env.orders().find((order) => order.id === auctionId)).toMatchObject({ state: 'filled', filledQty: '100' })
    expect(state(auctionId)).toBe('filled')
  })

  it.each([
    [STOCK, '收盘竞价只减仓卖单'],
    [COIN, '只减仓市价单'],
    [STOCK, '另一张先触发的止损'],
  ])('%s %s让仓位归零：手挂的旧止损当场撤掉，第二天买的新仓不会被它卖掉', async (instrument, by) => {
    const { env, account, place, stop, net } = await heldWithStop(
      instrument,
      '100',
      by === '收盘竞价只减仓卖单' ? '9.8' : '9.5',
    )
    if (by === '收盘竞价只减仓卖单') {
      place({ tif: 'at_close', reduceOnly: true })
      env.print(instrument, 10, cn('2026-12-22T14:59:58'))
      env.print(instrument, 9.6, cn('2026-12-22T15:00:00'))
    } else {
      if (by === '只减仓市价单') place({ reduceOnly: true })
      else expect(env.gateway.setProtection(account, instrument, { stopLoss: '9.8' }, 'ui').ok).toBe(true)
      env.print(instrument, 9.6, cn('2026-12-22T14:00:00'))
    }
    expect(net()).toBe(0)
    expect(env.orders().find((order) => order.id === stop)).toMatchObject({
      state: 'canceled',
      comment: '仓位已经没了',
    })
    env.print(instrument, 10, cn('2026-12-23T10:00:00'))
    place({ side: 'buy' })
    env.print(instrument, 10, cn('2026-12-23T10:00:01'))
    env.print(instrument, by === '收盘竞价只减仓卖单' ? 9.6 : 9.2, cn('2026-12-23T10:00:02'))
    expect(net()).toBe(100)
  })

  it('旧仓归零时，还没成交的新入场单和它带的止损都不撤；入场以后止损照常护着', async () => {
    const { env, account, place, stop, state, net } = await heldWithStop(PERP, '100', '9.5', true)
    const placed = env.gateway.place(
      { account, instrument: PERP, side: 'buy', type: 'limit', qty: '50', price: '9.7', stopLoss: '9' },
      'ui',
    )
    expect(placed.ok, placed.ok ? '' : why(placed)).toBe(true)
    const [entry, leg] = placed.ok ? placed.ids! : []
    place({ reduceOnly: true })
    env.print(PERP, 9.9, cn('2026-12-22T14:00:00'))
    expect(net()).toBe(0)
    expect([stop, entry!, leg!].map(state)).toEqual(['canceled', 'working', 'working'])
    env.print(PERP, 9.6, cn('2026-12-22T14:00:01'))
    expect(net()).toBe(50)
    env.print(PERP, 8.9, cn('2026-12-22T14:00:02'))
    expect(net()).toBe(0)
  })
})

describe('A 股股票不能卖空', () => {
  // 交收按 T+0 放开 T+1 那道，只剩品种规格的 allowShort（股票默认不能做空）
  it.each(['T+1', 'T+0'] as const)('%s：没有持仓卖不了，有持仓最多卖到持仓', async (settlement) => {
    const env = await setup(cn('2026-12-22T10:00:00'), undefined, settlement)
    const account = env.open('ashare')
    env.print(STOCK, 10, cn('2026-12-22T10:00:01'))
    const sell = (qty: string, extra: Record<string, string> = {}) =>
      env.gateway.place({ account, instrument: STOCK, side: 'sell', type: 'market', qty, ...extra }, 'ui')
    expect(sell('100')).toMatchObject({ ok: false, code: 'position' })
    expect(sell('100', { type: 'limit', price: '10.5' })).toMatchObject({ ok: false, code: 'position' })
    expect(sell('100', { type: 'stop', stopPrice: '9.5' })).toMatchObject({ ok: false, code: 'position' })
    expect(env.gateway.place(auctionOrder(account, 'sell', '100', 'at_close'), 'ui')).toMatchObject({
      ok: false,
      code: 'position',
    })
    expect(env.gateway.place({ account, instrument: STOCK, side: 'buy', type: 'market', qty: '100' }, 'ui').ok).toBe(
      true,
    )
    env.print(STOCK, 10, cn('2026-12-22T10:00:02'))
    env.clock.now = cn('2026-12-23T10:00:00')
    env.print(STOCK, 10, env.clock.now)
    expect(sell('200')).toMatchObject({ ok: false, code: 'position' })
    expect(sell('100').ok).toBe(true)
  })
})

describe('加密现货不能卖空，合约能', () => {
  it('没有持仓：现货卖单被拒，永续开空照收', async () => {
    const env = await setup(cn('2026-12-22T10:00:00'))
    const account = env.open('crypto')
    for (const ref of [COIN, PERP]) env.print(ref, 10, cn('2026-12-22T10:00:01'))
    const sell = (instrument: string) =>
      env.gateway.place({ account, instrument, side: 'sell', type: 'market', qty: '1' }, 'ui')
    expect(sell(COIN)).toMatchObject({ ok: false, code: 'position' })
    expect(sell(PERP).ok).toBe(true)
  })
})
