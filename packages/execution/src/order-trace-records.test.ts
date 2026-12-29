// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type Account,
  type InstrumentInput,
  type Order,
  type Trade,
  createLedger,
  createMemoryPort,
  sellableOfTrades,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { PaperFeed, PaperRules, RawPrint, Venue } from './types.ts'

// 订单追踪要的记录（#1992）：人下的单记意图、到达价与父单；被拦的单也记意图和原话。账户与行情的搭法同 paper-gateway.test.ts（模拟盘，#1108）。
// 下面是那份测试的头注释，只借搭法：模拟盘在网关里的行为：账户建在 paper 来源下，下单经同一条网关、锁与风控，撮合复用回放场所，成交写台账。
// A 股规则的情形（涨停价 11、跌停价 9、T+1、时段）由测试自己交（真实的由服务按行情与规则表算，见 service/src/trading/paper.ts）。

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 12, 2)
const STOCK = 'A1.XSHG'
const COIN = 'C1USDT.X'
const SPECS: Record<string, InstrumentInput> = {
  [STOCK]: { ref: STOCK, kind: 'stock', base: 'A1', quote: 'CNY', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  [COIN]: { ref: COIN, kind: 'spot', base: 'C1', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
}

async function setup(decorateVenue?: (venue: Venue) => Venue) {
  let counter = 0
  let now = T0
  const tapes = new Map<string, Set<(prints: RawPrint[]) => void>>()
  const feed: PaperFeed = {
    now: () => now,
    tape: (instrument, onPrints) => {
      const set = tapes.get(instrument) ?? new Set()
      set.add(onPrints)
      tapes.set(instrument, set)
      return () => void set.delete(onPrints)
    },
  }
  let phase: 'continuous' | 'closed' = 'continuous'
  const day = (time: number) => new Date(Math.floor(time / DAY) * DAY).toISOString().slice(0, 10)
  const rules: PaperRules = {
    market: (instrument) => (instrument === STOCK ? 'ashare' : instrument === COIN ? 'crypto' : null),
    ashare: ({ held, fills, reserved, now: at }) => {
      // 可卖走台账包的同一个函数；交易日在测试里按 UTC 自然日
      const { sellable } = sellableOfTrades(fills, reserved, {
        settlement: 'T+1',
        today: day(at),
        tradeDateOf: day,
      })
      return {
        ok: true,
        context: {
          lot: { min: 100, step: 100 },
          tickSize: '0.01',
          phase,
          settlement: 'T+1',
          limits: { up: '11', down: '9' },
          held: String(held),
          reserved,
          sellable,
        },
      }
    },
    settled: (_instrument, at, fills) => ({
      qty: sellableOfTrades(fills, '0', { settlement: 'T+1', today: day(at), tradeDateOf: day }).sellable,
      day: day(at),
    }),
    sealed: (instrument, price) => (instrument !== STOCK ? null : price >= 11 ? 'up' : price <= 9 ? 'down' : null),
  }
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => now,
    newId: () => `l${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    paper: { feed, rules },
    ...(decorateVenue ? { decorateVenue } : {}),
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++counter}`,
    wallNow: () => now,
    riskPollMs: 0,
  })
  const print = (instrument: string, price: number, step = 1000) => {
    now += step
    const raw: RawPrint = { id: `p${now}`, time: now, price, amount: 1e12, side: 'unknown', bid: price, ask: price }
    for (const listener of tapes.get(instrument) ?? []) listener([raw])
  }
  const open = (market: 'ashare' | 'crypto', cash = '100000') => {
    const opened = gateway.openPaperAccount({ name: '模拟', market, initialCash: cash })
    if (!opened.ok) throw new Error(why(opened))
    return opened.id!
  }
  return {
    ledger,
    gateway,
    print,
    open,
    setPhase: (next: typeof phase) => {
      phase = next
    },
    nextDay: () => {
      now += DAY
    },
    trades: () => ledger.query({ kind: 'trades' }) as Trade[],
    orders: () => ledger.query({ kind: 'orders' }) as Order[],
    account: (id: string) => (ledger.query({ kind: 'accounts' }) as Account[]).find((a) => a.id === id)!,
  }
}

const buy = (account: string, instrument: string, qty: string, price?: string) => ({
  account,
  instrument,
  side: 'buy' as const,
  type: price ? ('limit' as const) : ('market' as const),
  qty,
  ...(price ? { price } : {}),
})

describe('人工单的意图与追踪记录（#1992）', () => {
  it.each(['mid', 'mark'])('市价计划与意图共用一次行情（%s）', async (source) => {
    let reads = 0
    const env = await setup((venue) => ({
      ...venue,
      quote: () => {
        reads++
        return {
          book: source === 'mid' ? { bid: '99', ask: '101', time: T0 } : null,
          last: source === 'mid' ? { price: '102', time: T0 } : null,
          mark: { price: '103', time: T0 },
        }
      },
    }))
    const account = env.open('crypto')
    expect(env.gateway.place({ ...buy(account, COIN, '2'), stopLoss: '95' }, 'ui')).toMatchObject({ ok: true })
    expect(env.ledger.query({ kind: 'intents', account })).toMatchObject([
      {
        arrival: { source },
        plan: source === 'mid' ? { entry: '100', initialRisk: '10' } : { entry: '103', initialRisk: '16' },
      },
    ])
    expect(reads).toBe(1)
  })

  it('放行的单挂着意图（谁、到达价），改单后过程里有发出，括号单的出场单指着入场单', async () => {
    const env = await setup()
    const id = env.open('crypto', '100000')
    env.print(COIN, 100)
    // 第一次下这个品种才开始收它的行情（watch），下一笔起才有最新价可记
    env.gateway.place(buy(id, COIN, '1', '50'), 'ui')
    env.print(COIN, 100)
    const placed = env.gateway.place({ ...buy(id, COIN, '1', '100'), takeProfit: '120', stopLoss: '90' }, 'ui')
    expect(placed).toMatchObject({ ok: true })
    const [entry, takeProfit] = env.orders().sort((a, b) => a.id.localeCompare(b.id))
    const intents = env.ledger.query({ kind: 'intents' }) as {
      id: string
      by: string
      verdict: string
      arrival: unknown
    }[]
    expect(intents).toHaveLength(2)
    expect(intents[1]).toMatchObject({ by: 'human', verdict: 'allowed', arrival: { last: '100', source: 'last' } })
    const orders = env.orders()
    const root = orders.find((order) => order.id === (placed as { id: string }).id)!
    expect(root).toMatchObject({ by: 'human', intentId: intents[1].id })
    expect(orders.filter((order) => order.parentId === root.id)).toHaveLength(2)
    expect(entry && takeProfit).toBeTruthy()
  })

  it('被交易锁拦下的单没有委托，但记一条被拒的意图，写明规则和网关的原话', async () => {
    const env = await setup()
    const id = env.open('crypto', '100000')
    env.print(COIN, 100)
    env.gateway.setLocked(true)
    const result = env.gateway.place(buy(id, COIN, '1', '100'), 'ui')
    expect(result).toMatchObject({ ok: false, code: 'locked' })
    expect(env.orders()).toHaveLength(0)
    const [intent] = env.ledger.query({ kind: 'intents' }) as {
      verdict: string
      rulesHit: string[]
      reason: { message: string }
    }[]
    expect(intent).toMatchObject({ verdict: 'rejected', rulesHit: ['locked'] })
    expect(intent.reason.message.length).toBeGreaterThan(0)
  })

  it('意图先记放行、可下单同步失败（没生成委托）：意图改成被拒并补原话，订单表读得到', async () => {
    // 场所此刻没有时刻（回放结束那一类）：submitAll 一开头就拒，没生成委托
    const env = await setup((venue) => ({ ...venue, now: () => null }))
    const id = env.open('crypto', '100000')
    const before = env.orders().length
    const result = env.gateway.place(buy(id, COIN, '1', '50'), 'ui')
    expect(result.ok).toBe(false)
    expect(env.orders()).toHaveLength(before)
    const intents = env.ledger.query({ kind: 'intents' }) as {
      verdict: string
      rulesHit: string[]
      reason?: { message: string }
    }[]
    const last = intents[intents.length - 1]
    expect(last.verdict).toBe('rejected')
    expect(last.rulesHit).toHaveLength(1)
    expect(last.reason?.message.length).toBeGreaterThan(0)
  })
})
