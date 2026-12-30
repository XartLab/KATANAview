// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type Account,
  type InstrumentInput,
  type Order,
  type Trade,
  createLedger,
  createMemoryPort,
  dec,
  sellableOfTrades,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { createGateway, type GatewayDeps } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { OrderRequest, PaperFeed, PaperRules, RawPrint } from './types.ts'

// 模拟盘（#1108）在网关里的行为：账户建在 paper 来源下，下单经同一条网关、锁与风控，撮合复用回放场所，成交写台账。
// A 股规则的情形（涨停价 11、跌停价 9、T+1、时段）由测试自己交（真实的由服务按行情与规则表算，见 service/src/trading/paper.ts）。

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 12, 2)
const STOCK = 'A1.XSHG'
const COIN = 'C1USDT.X'
const PERP = 'C1USDT.P'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'C1', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  [STOCK]: { ref: STOCK, kind: 'stock', base: 'A1', quote: 'CNY', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  [COIN]: { ref: COIN, kind: 'spot', base: 'C1', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
}

async function setup(decorateVenue?: GatewayDeps['decorateVenue'], qtyStep = '0', lot = { min: 100, step: 100 }) {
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
  let phase: 'continuous' | 'closed' | 'break' = 'continuous'
  const limits = { up: '11', down: '9' }
  let tickSize = '0.01'
  const day = (time: number) => new Date(Math.floor(time / DAY) * DAY).toISOString().slice(0, 10)
  const rules: PaperRules = {
    market: (instrument) =>
      instrument === STOCK ? 'ashare' : instrument === COIN || instrument === PERP ? 'crypto' : null,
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
          lot,
          tickSize,
          phase,
          settlement: 'T+1',
          limits,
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
    sealed: (instrument, price) =>
      instrument !== STOCK ? null : price >= Number(limits.up) ? 'up' : price <= Number(limits.down) ? 'down' : null,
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
    decorateVenue,
    specFor: (ref) => (ref === PERP ? { ...SPECS[ref], qtyStep } : (SPECS[ref] ?? null)),
    newId: () => `g${++counter}`,
    wallNow: () => now,
    riskPollMs: 0,
  })
  const batch = (instrument: string, prices: { price: number; amount?: number }[], step = 1000) => {
    const raws = prices.map(({ price, amount = 1e12 }): RawPrint => {
      now += step
      return { id: `p${now}`, time: now, price, amount, side: 'unknown', bid: price, ask: price }
    })
    for (const listener of tapes.get(instrument) ?? []) listener(raws)
  }
  const print = (instrument: string, price: number, step = 1000) => batch(instrument, [{ price }], step)
  const open = (market: 'ashare' | 'crypto', cash = '100000') => {
    // 这里的用例按原价断言成交价：滑点设 0（比例滑点的用例在 paper-auction-gateway.test.ts）
    const opened = gateway.openPaperAccount({ name: '模拟', market, initialCash: cash, slippageBps: '0' })
    if (!opened.ok) throw new Error(why(opened))
    return opened.id!
  }
  return {
    ledger,
    gateway,
    print,
    batch,
    open,
    limits,
    setTick: (tick: string) => {
      tickSize = tick
    },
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
const sell = (account: string, instrument: string, qty: string, price?: string) => ({
  ...buy(account, instrument, qty, price),
  side: 'sell' as const,
})

async function oddHolding(first: number, takeProfit = false) {
  const env = await setup()
  const id = env.open('ashare')
  env.print(STOCK, 10)
  if (first) {
    expect(env.gateway.place(buy(id, STOCK, String(first), '10'), 'ui').ok).toBe(true)
    env.print(STOCK, 10)
  }
  if (takeProfit) expect(env.gateway.setProtection(id, STOCK, { takeProfit: '10.9' }, 'ui').ok).toBe(true)
  const entry = env.gateway.place(buy(id, STOCK, '100', '10'), 'ui')
  if (!entry.ok) throw new Error(why(entry))
  env.batch(STOCK, [{ price: 10, amount: 50 }])
  expect(env.gateway.cancel(entry.id!, 'ui').ok).toBe(true)
  env.nextDay()
  return { ...env, id }
}

describe('部分成交后的保护与减仓', () => {
  it('150 股挂卖零头再改价后，不能重复卖零头，剩余整手可以卖', async () => {
    const { gateway, id, print, trades } = await oddHolding(100)
    const first = gateway.place(sell(id, STOCK, '50', '10.5'), 'ui')
    if (!first.ok) throw new Error(why(first))
    expect(gateway.amend(first.id!, { price: '10.6' }, 'ui').ok).toBe(true)
    expect(gateway.place(sell(id, STOCK, '50', '10.5'), 'ui').ok).toBe(false)
    expect(gateway.place(sell(id, STOCK, '100', '10.5'), 'ui').ok).toBe(true)
    print(STOCK, 10.7)
    expect(
      trades()
        .filter((t) => t.side === 'sell')
        .map((t) => t.qty)
        .sort(),
    ).toEqual(['100', '50'])
  })

  it('350 股另挂 50 后，100 股卖单不能改为 150', async () => {
    const { gateway, id } = await oddHolding(300)
    expect(gateway.place(sell(id, STOCK, '50', '10.5'), 'ui').ok).toBe(true)
    const other = gateway.place(sell(id, STOCK, '100', '10.6'), 'ui')
    if (!other.ok) throw new Error(why(other))
    expect(gateway.amend(other.id!, { qty: '150' }, 'ui').ok).toBe(false)
  })

  it('150 股卖 100 成交 30，撤掉余单后才可以卖 20', async () => {
    const { gateway, id, batch } = await oddHolding(100)
    const first = gateway.place(sell(id, STOCK, '100', '10.5'), 'ui')
    if (!first.ok) throw new Error(why(first))
    batch(STOCK, [{ price: 10.5, amount: 30 }])
    expect(gateway.place(sell(id, STOCK, '20', '10.6'), 'ui').ok).toBe(false)
    expect(gateway.cancel(first.id!, 'ui').ok).toBe(true)
    expect(gateway.place(sell(id, STOCK, '20', '10.6'), 'ui').ok).toBe(true)
  })

  it('350 股卖 150 成交 20，改总量 250 后待卖 230', async () => {
    const { gateway, id, batch, orders } = await oddHolding(300)
    const first = gateway.place(sell(id, STOCK, '150', '10.5'), 'ui')
    if (!first.ok) throw new Error(why(first))
    batch(STOCK, [{ price: 10.5, amount: 20 }])
    expect(gateway.amend(first.id!, { qty: '250' }, 'ui').ok).toBe(true)
    expect(orders().find((o) => o.id === first.id)).toMatchObject({ qty: '250', filledQty: '20' })
  })

  it('科创板 350 股挂卖 200 后只能一次卖清余下 150', async () => {
    const { gateway, open, print, nextDay } = await setup(undefined, '0', { min: 200, step: 1 })
    const id = open('ashare')
    expect(gateway.place(buy(id, STOCK, '350', '10'), 'ui').ok).toBe(true)
    print(STOCK, 10)
    nextDay()
    for (const [qty, ok] of [
      ['200', true],
      ['100', false],
      ['150', true],
    ] as const)
      expect(gateway.place(sell(id, STOCK, qty, '10.5'), 'ui').ok).toBe(ok)
  })

  it.each(['8.5', '9.5', '8.8'])('普通止损从 %s 拖到 8.8 与直接挂单一样，9.4 不卖、跨日 8.7 卖', async (initial) => {
    const env = await setup()
    const id = env.open('ashare')
    env.gateway.place(buy(id, STOCK, '100', '10'), 'ui')
    env.print(STOCK, 10)
    env.nextDay()
    const stop = env.gateway.place({ ...sell(id, STOCK, '100'), type: 'stop', tif: 'GTC', stopPrice: initial }, 'ui')
    if (!stop.ok) throw new Error(why(stop))
    if (initial !== '8.8') expect(env.gateway.amend(stop.id!, { stopPrice: '8.8' }, 'ui').ok).toBe(true)
    env.print(STOCK, 9.4)
    env.print(STOCK, 9.2)
    expect(env.orders().find((o) => o.id === stop.id)).toMatchObject({ state: 'working', stopPrice: '8.8' })
    env.nextDay()
    Object.assign(env.limits, { down: '8.28', up: '10.12' })
    env.print(STOCK, 8.7)
    expect(env.orders().find((o) => o.id === stop.id)).toMatchObject({ state: 'filled', filledQty: '100' })
    expect(env.trades().filter((t) => t.side === 'sell')).toMatchObject([{ qty: '100', price: '8.7' }])
  })

  it('括号改价允许触发价低于跌停，止盈超过涨停时两腿都不改', async () => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    const entry = env.gateway.place({ ...buy(id, STOCK, '100', '10'), stopLoss: '9.5', takeProfit: '10.9' }, 'ui')
    if (!entry.ok) throw new Error(why(entry))
    expect(env.gateway.setBrackets(entry.id!, { stopLoss: '8.8' }, 'ui').ok).toBe(true)
    expect(env.gateway.setBrackets(entry.id!, { stopLoss: '8.7', takeProfit: '11.1' }, 'ui')).toMatchObject({
      ok: false,
      rule: 'ashare.limitUp',
    })
    expect(env.orders().find((o) => o.type === 'stop')?.stopPrice).toBe('8.8')
    expect(env.orders().find((o) => o.side === 'sell' && o.type === 'limit')?.price).toBe('10.9')
  })

  it.each([
    [100, true],
    [50, true],
    [100, false],
    [50, false],
  ] as const)('第二笔买成 %i 股，首笔双腿 %s，隔夜可独立卖完第二笔', async (amount, both) => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    expect(
      env.gateway.place(
        { ...buy(id, STOCK, '100', '10'), stopLoss: '9.5', ...(both ? { takeProfit: '10.9' } : {}) },
        'ui',
      ).ok,
    ).toBe(true)
    env.print(STOCK, 10)
    const next = env.gateway.place(buy(id, STOCK, '100', '10'), 'ui')
    if (!next.ok) throw new Error(why(next))
    env.batch(STOCK, [{ price: 10, amount }])
    if (amount === 50) expect(env.gateway.cancel(next.id!, 'ui').ok).toBe(true)
    env.nextDay()
    expect(env.gateway.place(sell(id, STOCK, String(amount), '10.5'), 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 10.6)
    env.print(STOCK, 9.4)
    expect(
      env
        .trades()
        .filter((t) => t.side === 'sell')
        .map((t) => t.qty),
    ).toEqual([String(amount), '100'])
  })

  it('零成交买单的休眠止损不妨碍卖出隔夜 100 股', async () => {
    const { gateway, open, print, nextDay } = await setup()
    const id = open('ashare')
    expect(gateway.place(buy(id, STOCK, '100', '10'), 'ui').ok).toBe(true)
    print(STOCK, 10)
    nextDay()
    expect(gateway.place({ ...buy(id, STOCK, '100', '9.8'), stopLoss: '9.5' }, 'ui').ok).toBe(true)
    expect(gateway.place(sell(id, STOCK, '100', '10.5'), 'ui').ok).toBe(true)
  })

  it('挂买带休眠止损后仍可拖动原卖单价格', async () => {
    const { gateway, id } = await oddHolding(100)
    const first = gateway.place(sell(id, STOCK, '100', '10.5'), 'ui')
    if (!first.ok) throw new Error(why(first))
    expect(gateway.place({ ...buy(id, STOCK, '100', '9.8'), stopLoss: '9.5' }, 'ui').ok).toBe(true)
    expect(gateway.amend(first.id!, { price: '10.4' }, 'ui').ok).toBe(true)
  })

  it.each([true, false])('持仓 150 股，原有止盈 %s，止损能卖完', async (replace) => {
    const env = await oddHolding(100, replace)
    const input = replace ? { takeProfit: null, stopLoss: '9.5' } : { stopLoss: '9.5' }
    expect(env.gateway.setProtection(env.id, STOCK, input, 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 9.4)
    expect(env.trades().at(-1)).toMatchObject({ side: 'sell', qty: '150' })
  })

  it('持仓 150 股仍能单卖 100 股', async () => {
    const env = await oddHolding(100)
    expect(env.gateway.place(sell(env.id, STOCK, '100', '10.5'), 'ui').ok).toBe(true)
    env.print(STOCK, 10.5)
    expect(env.trades().at(-1)).toMatchObject({ side: 'sell', qty: '100' })
  })

  it('卖完 50 股的挂单可补双腿，止损可在场上改价', async () => {
    const env = await oddHolding(0)
    const entry = env.gateway.place(sell(env.id, STOCK, '50', '10.5'), 'ui')
    if (!entry.ok) throw new Error(why(entry))
    expect(env.gateway.setBrackets(entry.id!, { takeProfit: '10', stopLoss: '10.8' }, 'ui')).toMatchObject({ ok: true })
    const stop = env.orders().find((order) => order.type === 'stop')!
    expect(env.gateway.amend(stop.id, { stopPrice: '10.9' }, 'ui').ok).toBe(true)
    expect(env.orders().filter((order) => order.parentId === entry.id)).toMatchObject([
      { price: '10', state: 'working' },
      { stopPrice: '10.9', state: 'working' },
    ])
  })

  it.each(['换持仓保护', '补双腿', '括号改价'])('%s 时第二腿价位不合，台账与场所均不动', async (path) => {
    const calls: string[] = []
    const env = await setup((venue) => ({
      ...venue,
      submit: (...args) => {
        calls.push('submit')
        return venue.submit(...args)
      },
      amend: (...args) => {
        calls.push('amend')
        return venue.amend(...args)
      },
      cancel: (...args) => {
        calls.push('cancel')
        return venue.cancel(...args)
      },
    }))
    const id = env.open('ashare')
    env.print(STOCK, 10)
    const entry = env.gateway.place(buy(id, STOCK, '100', '10'), 'ui')
    if (!entry.ok) throw new Error(why(entry))
    if (path === '换持仓保护') {
      env.print(STOCK, 10)
      expect(env.gateway.setProtection(id, STOCK, { takeProfit: '10.9' }, 'ui').ok).toBe(true)
    } else if (path === '括号改价') {
      expect(env.gateway.setBrackets(entry.id!, { takeProfit: '10.9', stopLoss: '9.5' }, 'ui').ok).toBe(true)
    }
    const before = structuredClone(env.orders())
    calls.length = 0
    env.setTick('0.1')
    const result =
      path === '换持仓保护'
        ? env.gateway.setProtection(id, STOCK, { takeProfit: null, stopLoss: '9.51' }, 'ui')
        : env.gateway.setBrackets(entry.id!, { takeProfit: '10.8', stopLoss: '9.51' }, 'ui')
    expect(result).toMatchObject({ ok: false, rule: 'ashare.tick' })
    expect(calls).toEqual([])
    expect(env.orders()).toEqual(before)
  })

  it.each(['close', 'flatten', 'reverse', '急停'] as const)('沿用 #3497 的 %s 减仓行为', async (path) => {
    const env = await setup()
    const id = env.open('crypto')
    const instrument = path === 'reverse' ? PERP : COIN
    env.print(instrument, 100)
    expect(env.gateway.place(buy(id, instrument, '1.5'), 'ui').ok).toBe(true)
    env.print(instrument, 100)
    expect(env.gateway.setProtection(id, instrument, { stopLoss: '95' }, 'ui').ok).toBe(true)
    if (path === '急停') {
      expect(env.gateway.place(buy(id, instrument, '1', '90'), 'ui').ok).toBe(true)
      env.gateway.setLocked(true)
      env.gateway.cancelAll(id, undefined, 'ui')
      expect(env.orders().find((order) => order.price === '90')?.state).toBe('canceled')
    } else {
      const result =
        path === 'flatten'
          ? env.gateway.flatten([{ accountId: id, instrument }], 'ui')
          : env.gateway[path](id, instrument, 'ui')
      expect(result.ok).toBe(true)
    }
    env.print(instrument, path === '急停' ? 94 : 100)
    expect(env.trades()).toMatchObject([
      { side: 'buy', qty: '1.5' },
      { side: 'sell', qty: path === 'reverse' ? '3' : '1.5' },
    ])
  })
})

it('跨日加量要重查原限价，拒绝后仍只成交原来 100 股', async () => {
  const env = await setup()
  const id = env.open('ashare')
  env.print(STOCK, 9)
  const entry = env.gateway.place({ ...buy(id, STOCK, '100', '10.9'), tif: 'GTC' }, 'ui')
  if (!entry.ok) throw new Error(why(entry))
  env.nextDay()
  Object.assign(env.limits, { up: '9.9', down: '8.1' })
  expect(env.gateway.place(buy(id, STOCK, '200', '10.9'), 'ui')).toMatchObject({ ok: false, rule: 'ashare.limitUp' })
  expect(env.gateway.amend(entry.id!, { qty: '200' }, 'ui')).toMatchObject({ ok: false, rule: 'ashare.limitUp' })
  env.print(STOCK, 9.8)
  expect(env.trades()).toMatchObject([{ qty: '100' }])
})

describe('改单沿用收单规则', () => {
  async function selling(instrument = STOCK) {
    const env = await setup()
    const id = env.open(instrument === STOCK ? 'ashare' : 'crypto')
    env.print(instrument, 10)
    expect(env.gateway.place(buy(id, instrument, '300', '10'), 'ui').ok).toBe(true)
    env.print(instrument, 10)
    env.nextDay()
    const placed = env.gateway.place(sell(id, instrument, '200', '10.5'), 'ui')
    if (!placed.ok) throw new Error(why(placed))
    return { ...env, orderId: placed.id! }
  }

  it.each([
    [{ qty: '400' }, 'position', 'ashare.t1'],
    [{ price: '11.01' }, 'invalid', 'ashare.limitUp'],
    [{ qty: '150' }, 'invalid', 'ashare.lot'],
    [{ price: '10.6' }, 'venue', 'ashare.session'],
  ] as const)('A 股卖单改成 %j 时拒绝，保留原单（%s，%s）', async (patch, code, rule) => {
    const env = await selling()
    if (rule === 'ashare.session') env.setPhase('break')
    expect(env.gateway.amend(env.orderId, patch, 'ui')).toMatchObject({ ok: false, code, rule })
    expect(env.orders().find((o) => o.id === env.orderId)).toMatchObject({ qty: '200', price: '10.5' })
  })

  it('现货卖单能改到全部持仓，再多就拒绝', async () => {
    const env = await selling(COIN)
    expect(env.gateway.amend(env.orderId, { qty: '300' }, 'ui').ok).toBe(true)
    expect(env.gateway.amend(env.orderId, { qty: '301' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
  })

  it('只减数量、只改合规价都放行', async () => {
    const env = await selling()
    expect(env.gateway.amend(env.orderId, { qty: '100' }, 'ui').ok).toBe(true)
    expect(env.gateway.amend(env.orderId, { price: '10.8' }, 'ui').ok).toBe(true)
  })

  it('成交 50 股后可以改价，改量按总数判手数、按余量判可卖', async () => {
    const env = await selling()
    env.batch(STOCK, [{ price: 10.5, amount: 50 }])
    expect(env.orders().find((o) => o.id === env.orderId)?.filledQty).toBe('50')
    expect(env.gateway.amend(env.orderId, { price: '10.8' }, 'ui').ok).toBe(true)
    expect(env.gateway.amend(env.orderId, { qty: '300' }, 'ui').ok).toBe(true)
    expect(env.gateway.amend(env.orderId, { qty: '400' }, 'ui')).toMatchObject({ ok: false, rule: 'ashare.t1' })
  })

  it('今天买的股午休也能挂止损，改到跌停以下', async () => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    env.gateway.place(buy(id, STOCK, '100', '10'), 'ui')
    env.print(STOCK, 10)
    env.setPhase('break')
    expect(env.gateway.setProtection(id, STOCK, { stopLoss: '9.5' }, 'ui').ok).toBe(true)
    expect(env.gateway.setProtection(id, STOCK, { stopLoss: '8.9' }, 'ui').ok).toBe(true)
    const stop = env.orders().find((o) => o.type === 'stop')!
    expect(env.gateway.amend(stop.id, { stopPrice: '8.8' }, 'ui').ok).toBe(true)
    expect(env.gateway.amend(stop.id, { qty: '50' }, 'ui')).toMatchObject({ ok: false, rule: 'ashare.lot' })
  })

  it('只减仓的卖单改大时仍可用止损保护着的仓位', async () => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    env.gateway.place(buy(id, STOCK, '300', '10'), 'ui')
    env.print(STOCK, 10)
    env.nextDay()
    expect(env.gateway.setProtection(id, STOCK, { stopLoss: '9.5' }, 'ui').ok).toBe(true)
    const placed = env.gateway.place({ ...sell(id, STOCK, '100', '10.5'), reduceOnly: true }, 'ui')
    if (!placed.ok) throw new Error(why(placed))
    expect(env.gateway.amend(placed.id!, { qty: '300' }, 'ui').ok).toBe(true)
    expect(env.gateway.amend(placed.id!, { qty: '400' }, 'ui')).toMatchObject({ ok: false, rule: 'ashare.t1' })
  })
})

it.each(['limit', 'stop'])('补双腿时场所拒绝 %s，整组附件都不在场', async (type) => {
  const env = await setup((venue) => ({
    ...venue,
    submit: (order, account) =>
      order.link === 'bracket' && order.type === type
        ? { ok: false, code: 'venue', message: { id: 'test.busy', message: '交易所忙' } }
        : venue.submit(order, account),
  }))
  const id = env.open('ashare')
  env.print(STOCK, 10)
  const entry = env.gateway.place(buy(id, STOCK, '100', '10'), 'ui')
  if (!entry.ok) throw new Error(why(entry))
  expect(env.gateway.setBrackets(entry.id!, { takeProfit: '10.8', stopLoss: '9.5' }, 'ui')).toMatchObject({
    ok: false,
    code: 'venue',
  })
  const live = env.orders().filter((order) => order.parentId === entry.id && order.state === 'working')
  expect(live).toEqual([])
})

describe('模拟盘分档保护', () => {
  const levels = [
    { qty: '1', takeProfit: '110', stopLoss: '95' },
    { qty: '1', takeProfit: '120', stopLoss: '90' },
  ]
  async function held(decorate?: GatewayDeps['decorateVenue'], short = false) {
    const env = await setup(decorate, '0.1')
    const id = env.open('crypto')
    const enter = short ? sell : buy
    expect(env.gateway.place(enter(id, PERP, '2'), 'ui').ok).toBe(true)
    env.print(PERP, 100)
    const active = () => env.orders().filter((order) => order.state === 'working' || order.state === 'partial')
    const qty = () =>
      env.ledger
        .derive()
        .positions(id)
        .find((p) => p.instrument === PERP)?.qty ?? '0'
    const replace = (next = levels, expected = active(), positionQty = '2') =>
      env.gateway.setProtection(
        id,
        PERP,
        { levels: next, positionQty, expectedExits: expected.map(({ id, rev }) => ({ id, rev })) },
        'ui',
      )
    return { ...env, id, active, qty, replace }
  }

  it.each([
    { initial: { takeProfit: '110' }, extra: { stopLoss: '95' }, trigger: 94 },
    { initial: { stopLoss: '95' }, extra: { takeProfit: '110' }, trigger: 111 },
  ])('成交后补齐随单保护 $extra，部分平仓后两腿仍同组，补上的腿能平掉余仓', async ({ initial, extra, trigger }) => {
    const env = await setup()
    const id = env.open('crypto')
    const entry = env.gateway.place({ ...buy(id, PERP, '2'), ...initial }, 'ui')
    expect(entry.ok).toBe(true)
    env.print(PERP, 100)
    expect(env.gateway.setProtection(id, PERP, extra, 'ui').ok).toBe(true)
    expect(env.gateway.place({ ...sell(id, PERP, '1'), reduceOnly: true }, 'ui').ok).toBe(true)
    env.print(PERP, 100)
    const active = () => env.orders().filter((order) => order.state === 'working' || order.state === 'partial')
    expect(active()).toHaveLength(2)
    for (const leg of active()) expect(leg).toMatchObject({ parentId: entry.ok && entry.id, qty: '1' })
    expect(env.gateway.setProtection(id, PERP, { stopLoss: '96' }, 'ui').ok).toBe(true)
    env.print(PERP, trigger)
    expect(active()).toEqual([])
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((p) => !dec(p.qty).isZero()),
    ).toEqual([])
  })

  it('两组随单保护减仓后同笔穿过两档也不能开反向仓', async () => {
    const env = await setup()
    const id = env.open('crypto')
    for (const leg of levels) expect(env.gateway.place({ ...buy(id, PERP, '1'), ...leg }, 'ui').ok).toBe(true)
    env.print(PERP, 100)
    expect(env.gateway.place({ ...sell(id, PERP, '1'), reduceOnly: true }, 'ui').ok).toBe(true)
    env.print(PERP, 100)
    env.print(PERP, 130)
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((p) => !dec(p.qty).isZero()),
    ).toEqual([])
  })

  it('每档只在组内互撤，部分止盈后止损按本档剩余量成交，另一档不变', async () => {
    const env = await held()
    expect(env.replace()).toMatchObject({ ok: true })
    expect(env.active()).toHaveLength(4)
    const first = env.active().find((o) => o.price === '110')!
    const stop = env.active().find((o) => o.stopPrice === '95')!
    expect(stop.exchangeOrderId).toBe(`oco:${first.id}`)
    expect(env.gateway.setProtection(env.id, PERP, { stopLoss: '96' }, 'ui').ok).toBe(false)
    expect(env.gateway.amend(stop.id, { stopPrice: '101' }, 'ui').ok).toBe(false)
    expect(env.gateway.amend(stop.id, { stopPrice: '96' }, 'ui').ok).toBe(true)
    env.batch(PERP, [{ price: 111, amount: 0.4 }, { price: 95 }])
    expect(env.qty()).toBe('1')
    expect(
      env
        .active()
        .map((o) => o.price ?? o.stopPrice)
        .sort((a, b) => Number(a) - Number(b)),
    ).toEqual(['90', '120'])
    env.print(PERP, 121)
    expect(env.qty()).toBe('0')
    expect(env.active()).toEqual([])
  })

  it.each([
    { side: '多头', short: false, last: 80, first: '90', next: '95', stop: '70', other: '65', touch: 91, through: 96 },
    {
      side: '空头',
      short: true,
      last: 120,
      first: '110',
      next: '105',
      stop: '130',
      other: '135',
      touch: 109,
      through: 104,
    },
  ])(
    '$side浮亏时按最新价判方向，首档部分止盈后保留另一档，跳过两档打平后可反向新开',
    async ({ short, last, first, next, stop, other, touch, through }) => {
      const env = await held(undefined, short)
      // 成本 100。止盈价在最新价与成本之间，即使成交后仍亏损也允许挂。
      env.print(PERP, last)
      const pair = { takeProfit: first, stopLoss: stop }
      expect(env.gateway.setProtection(env.id, PERP, pair, 'ui').ok).toBe(true)
      const plan = [
        { qty: '1', ...pair },
        { qty: '1', takeProfit: next, stopLoss: other },
      ]
      expect(env.replace(plan, env.active(), short ? '-2' : '2').ok).toBe(true)
      const firstId = env.active().find((o) => o.price === first)!.id
      expect(env.gateway.amend(firstId, { price: String(last) }, 'ui').ok).toBe(false)
      expect(env.gateway.amend(firstId, { price: String(Number(first) + (short ? 1 : -1)) }, 'ui').ok).toBe(true)
      expect(env.gateway.amend(firstId, { price: first }, 'ui').ok).toBe(true)
      const another = () => env.active().filter((o) => o.price === next || o.stopPrice === other)
      const untouched = another()
      expect(untouched).toHaveLength(2)
      env.batch(PERP, [{ price: touch, amount: 0.4 }])
      expect(env.qty()).toBe(short ? '-1.6' : '1.6')
      expect(env.active().find((o) => o.price === first)).toMatchObject({
        state: 'partial',
        filledQty: '0.4',
        avgPrice: first,
      })
      expect(env.active().find((o) => o.stopPrice === stop)?.qty).toBe('0.6')
      expect(another()).toEqual(untouched)
      env.print(PERP, through)
      expect(env.qty()).toBe('0')
      expect(env.active()).toEqual([])

      // 单档保护随新仓重新建立，价格穿过原止损不会激活旧单。
      const reopen = short ? buy : sell
      expect(env.gateway.place(reopen(env.id, PERP, '1'), 'ui').ok).toBe(true)
      env.print(PERP, 100)
      expect(env.qty()).toBe(short ? '1' : '-1')
      expect(env.gateway.setProtection(env.id, PERP, { takeProfit: stop, stopLoss: next }, 'ui').ok).toBe(false)
      expect(
        env.gateway.setProtection(env.id, PERP, { takeProfit: stop, stopLoss: short ? '90' : '110' }, 'ui').ok,
      ).toBe(true)
      env.print(PERP, short ? 140 : 60)
      expect(env.qty()).toBe('0')
      expect(env.active()).toEqual([])
    },
  )

  it('换档需仓位和版本一致，错侧、错步长、超量、松止损全部拒绝且原单不动', async () => {
    const env = await held()
    expect(env.replace().ok).toBe(true)
    const before = env.active()
    expect(env.replace([], before).ok).toBe(false)
    expect(env.replace(levels, before, '-2').ok).toBe(false)
    expect(env.replace(levels, []).ok).toBe(false)
    expect(
      env.replace(
        levels,
        before.map((o) => ({ ...o, rev: o.rev + 1 })),
      ).ok,
    ).toBe(false)
    for (const patch of [
      { takeProfit: '100' },
      { stopLoss: '100' },
      { qty: '1.1' },
      { qty: '0.01' },
      { takeProfit: '110.009' },
    ])
      expect(env.replace([levels[0], { ...levels[1], ...patch }]).ok).toBe(false)
    env.gateway.setLocked(true)
    expect(env.replace([{ ...levels[0], stopLoss: '93' }, levels[1]])).toMatchObject({ ok: false, code: 'locked' })
    expect(env.active()).toEqual(before)
    expect(env.replace([{ ...levels[0], stopLoss: '97' }, levels[1]]).ok).toBe(true)
  })

  it('持仓保护与只减仓单同批到价，分摊同一份可平量', async () => {
    const env = await held()
    expect(env.replace().ok).toBe(true)
    expect(env.gateway.place({ ...sell(env.id, PERP, '2', '115'), reduceOnly: true }, 'ui').ok).toBe(true)
    env.batch(PERP, [{ price: 111 }, { price: 121 }])
    expect(env.qty()).toBe('0')
    env.print(PERP, 121)
    expect(env.active()).toEqual([])
    expect(env.qty()).toBe('0')
  })

  it('已成交入场的附件随换档撤掉，挂单和对应腿不动；用最新价而非成本判断止损方向', async () => {
    const env = await setup()
    const id = env.open('crypto')
    expect(env.gateway.place({ ...buy(id, PERP, '2'), takeProfit: '150', stopLoss: '88' }, 'ui').ok).toBe(true)
    env.print(PERP, 100)
    const old = env.orders().filter((o) => o.state === 'working')
    expect(old).toHaveLength(2)
    const pending = env.gateway.place({ ...buy(id, PERP, '1', '80'), takeProfit: '90', stopLoss: '75' }, 'ui')
    if (!pending.ok) throw new Error(why(pending))
    env.print(PERP, 120)
    const input = { levels: [{ qty: '2', takeProfit: '140', stopLoss: '110' }], positionQty: '2', expectedExits: old }
    expect(env.gateway.setProtection(id, PERP, input, 'ui').ok).toBe(true)
    expect(
      env
        .orders()
        .filter((o) => old.some((v) => v.id === o.id))
        .every((o) => o.state === 'canceled'),
    ).toBe(true)
    expect(
      env.orders().filter((o) => o.state === 'working' && (o.id === pending.id || o.parentId === pending.id)),
    ).toHaveLength(3)
  })

  it('只撤选中的一腿，禁止单独扩量；手工减仓后同档两腿一样大', async () => {
    const env = await held()
    expect(env.replace().ok).toBe(true)
    const first = env.active().find((order) => order.price === '110')!
    expect(env.gateway.amend(first.id, { qty: '2' }, 'ui').ok).toBe(false)
    expect(env.gateway.cancel(first.id, 'ui').ok).toBe(true)
    expect(env.active()).toHaveLength(3)
    expect(env.active().some((order) => order.stopPrice === '95')).toBe(true)
    expect(env.gateway.place({ ...sell(env.id, PERP, '0.5'), reduceOnly: true }, 'ui').ok).toBe(true)
    env.print(PERP, 100)
    // 两档都没超过剩下的 1.5，谁也不提前缩；两张都触发时按当时净仓截断
    const second = env.active().filter((order) => order.stopPrice === '90' || order.price === '120')
    expect(second.map((order) => order.qty)).toEqual(['1', '1'])
    env.print(PERP, 80)
    expect(env.qty()).toBe('0')
  })

  it('拒绝缺少持仓快照的分档请求', async () => {
    const env = await held()
    expect(env.gateway.setProtection(env.id, PERP, { levels }, 'ui').ok).toBe(false)
    expect(env.active()).toHaveLength(0)
  })

  it('空头仓位用负数快照和相反的止盈止损方向，四档独立成交', async () => {
    const env = await setup()
    const id = env.open('crypto')
    expect(env.gateway.place(sell(id, PERP, '4'), 'ui').ok).toBe(true)
    env.print(PERP, 100)
    const plan = {
      positionQty: '-4',
      expectedExits: [],
      levels: [1, 2, 3, 4].map((i) => ({ qty: '1', takeProfit: String(100 - i), stopLoss: String(100 + i) })),
    }
    expect(env.gateway.setProtection(id, PERP, { ...plan, levels }, 'ui').ok).toBe(false)
    expect(env.gateway.setProtection(id, PERP, { ...plan, levels: [...plan.levels, plan.levels[0]] }, 'ui').ok).toBe(
      false,
    )
    expect(env.gateway.setProtection(id, PERP, plan, 'ui').ok).toBe(true)
    env.print(PERP, 98.5)
    expect(env.orders().filter((o) => o.state === 'working')).toHaveLength(6)
    env.print(PERP, 105)
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((p) => !dec(p.qty).isZero()),
    ).toEqual([])
  })

  it('后续腿被场所拒绝时只撤本次新单', async () => {
    let fail = false
    const env = await held((venue) => ({
      ...venue,
      submit: (order, account) =>
        fail && order.stopPrice === '90'
          ? { ok: false, code: 'venue', message: { id: 'test.reject', message: 'reject' } }
          : venue.submit(order, account),
    }))
    expect(env.gateway.setProtection(env.id, PERP, { stopLoss: '88' }, 'ui').ok).toBe(true)
    const before = env.active()
    fail = true
    expect(env.replace()).toMatchObject({ ok: false, code: 'venue' })
    expect(env.active()).toEqual(before)
  })
})

describe('模拟盘账户', () => {
  it('账户来源是 paper，带市场与费率默认值，初始资金记一笔入金', async () => {
    const env = await setup()
    const id = env.open('ashare')
    expect(env.account(id)).toMatchObject({
      source: 'paper',
      currency: 'CNY',
      paper: { market: 'ashare', commissionRate: '0.00025', commissionMin: '5', stampRate: '0.0005', resets: 0 },
    })
    expect(env.gateway.venues().some((item) => item.source === 'paper')).toBe(true)
    expect(env.ledger.derive().summary(id)?.balance).toBe('100000')
  })

  it('买现货、股票要有钱：超过可用资金的买单被拒，已持仓占的成本与挂着的买单也占着', async () => {
    const env = await setup()
    const id = env.open('crypto', '1000')
    env.print(COIN, 100)
    expect(env.gateway.place(buy(id, COIN, '9', '100'), 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.place(buy(id, COIN, '2', '100'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
  })

  it('账户只能交易自己市场的品种', async () => {
    const env = await setup()
    const id = env.open('crypto')
    expect(env.gateway.place(buy(id, STOCK, '100'), 'ui')).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('挂单数没有写死的上限', () => {
  it('一个账户挂到 201 张限价单仍然都收下（原来第 201 张被拒）', async () => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(COIN, 100)
    const results = Array.from({ length: 201 }, () => env.gateway.place(buy(id, COIN, '0.01', '50'), 'ui'))
    expect(results.filter((result) => !result.ok)).toEqual([])
    expect(env.orders().filter((order) => order.state === 'working')).toHaveLength(201)
  })
})

describe('模拟盘的只减仓挂单', () => {
  it.each([true, false])('第二腿改价失败后保留原来两腿，已入场=%s', async (filled) => {
    let changes = 0
    const env = await setup((venue) => ({
      ...venue,
      amend(id, patch) {
        if (++changes === 2) return { ok: false, code: 'venue', message: { id: 'test.reject', message: '拒绝' } }
        return venue.amend(id, patch)
      },
    }))
    const account = env.open('crypto')
    const entry = env.gateway.place(buy(account, PERP, '2', '100'), 'ui')
    if (!entry.ok) throw new Error(why(entry))
    if (filled) env.print(PERP, 100)
    const change = (takeProfit: string, stopLoss: string) =>
      filled
        ? env.gateway.setProtection(account, PERP, { takeProfit, stopLoss }, 'ui')
        : env.gateway.setBrackets(entry.id!, { takeProfit, stopLoss }, 'ui')
    expect(change('110', '90').ok).toBe(true)
    expect(change('112', '92').ok).toBe(false)
    expect(
      env
        .orders()
        .filter((o) => o.side === 'sell')
        .map((o) => o.price ?? o.stopPrice)
        .sort((a, b) => Number(b) - Number(a)),
    ).toEqual(['110', '90'])
    if (!filled) env.print(PERP, 100)
    env.print(PERP, 111)
    expect(
      env
        .trades()
        .filter((t) => t.side === 'sell')
        .map((t) => t.qty),
    ).toEqual(['2'])
  })
  it('部分成交后撤入场单，每条附件只缩一次，改止损沿用原单并保留互撤', async () => {
    const resized: string[] = []
    const env = await setup(
      (venue) => ({
        ...venue,
        amend(orderId, patch) {
          if (patch.qty !== undefined) resized.push(orderId)
          return venue.amend(orderId, patch)
        },
      }),
      '0.1',
    )
    const id = env.open('crypto')
    const entry = env.gateway.place({ ...buy(id, PERP, '2', '100'), takeProfit: '110', stopLoss: '90' }, 'ui')
    if (!entry.ok) throw new Error(why(entry))
    env.batch(PERP, [{ price: 99, amount: 0.5 }])
    const active = () => env.orders().filter((o) => o.state === 'working' || o.state === 'partial')
    const legs = active().filter((o) => o.parentId === entry.id)
    expect(legs.map((o) => o.qty)).toEqual(['2', '2'])
    const stop = legs.find((o) => o.type === 'stop')!
    const take = legs.find((o) => o.type === 'limit')!
    // 入场单还能继续成交，不能在同一份仓位上另挂整仓或分档保护。
    expect.soft(env.gateway.setProtection(id, PERP, { stopLoss: '95' }, 'ui').ok).toBe(false)
    const plan = { levels: [{ qty: '0.5', takeProfit: '110', stopLoss: '95' }], positionQty: '0.5', expectedExits: [] }
    expect.soft(env.gateway.setProtection(id, PERP, plan, 'ui').ok).toBe(false)
    expect(env.gateway.cancel(entry.id!, 'ui').ok).toBe(true)
    expect.soft(active().map((o) => o.qty)).toEqual(['0.5', '0.5'])
    expect.soft(resized.sort()).toEqual([stop.id, take.id].sort())
    expect(env.gateway.setProtection(id, PERP, { stopLoss: '95' }, 'ui').ok).toBe(true)
    expect(active()).toHaveLength(2)
    expect(active().find((o) => o.id === stop.id)).toMatchObject({ stopPrice: '95', qty: '0.5' })
    env.print(PERP, 94)
    expect(active()).toEqual([])
    expect(env.orders().find((o) => o.id === stop.id)).toMatchObject({ state: 'filled', filledQty: '0.5' })
    expect(env.orders().find((o) => o.id === take.id)?.state).toBe('canceled')
  })

  it('部分成交撤单不借用原有仓位，部分覆盖时不能用整仓快捷操作重复挂止损', async () => {
    const env = await setup(undefined, '0.1')
    const id = env.open('crypto')
    expect(env.gateway.place(buy(id, PERP, '1'), 'ui').ok).toBe(true)
    env.print(PERP, 100)
    const entry = env.gateway.place({ ...buy(id, PERP, '2', '100'), takeProfit: '110', stopLoss: '90' }, 'ui')
    if (!entry.ok) throw new Error(why(entry))
    env.batch(PERP, [
      { price: 99, amount: 0.5 },
      { price: 111, amount: 0.2 },
    ])
    expect(env.gateway.cancel(entry.id!, 'ui').ok).toBe(true)
    const active = () => env.orders().filter((o) => o.state === 'working' || o.state === 'partial')
    const legs = active()
    expect.soft(legs.map((o) => dec(o.qty).minus(o.filledQty).toString())).toEqual(['0.3', '0.3'])
    expect(env.gateway.setProtection(id, PERP, { stopLoss: '95' }, 'ui').ok).toBe(false)
    expect(active()).toEqual(legs)
    const stop = legs.find((o) => o.type === 'stop')!
    expect(env.gateway.amend(stop.id, { stopPrice: '95' }, 'ui').ok).toBe(true)
    env.print(PERP, 94)
    expect(active()).toEqual([])
    expect(
      env.ledger
        .derive()
        .positions(id)
        .find((p) => p.instrument === PERP)?.qty,
    ).toBe('1')
  })

  it('票据减仓和全平同步缩小、撤销已成交入场单的保护腿，不碰未成交挂单', async () => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(PERP, 100)
    const entry = env.gateway.place({ ...buy(id, PERP, '2'), takeProfit: '110', stopLoss: '90' }, 'ui')
    expect(entry.ok).toBe(true)
    if (!entry.ok) throw new Error(why(entry))
    env.print(PERP, 100)
    const pending = env.gateway.place({ ...buy(id, PERP, '1', '70'), takeProfit: '80', stopLoss: '60' }, 'ui')
    if (!pending.ok) throw new Error(why(pending))
    const legs = (parentId: string | undefined) => env.orders().filter((row) => row.parentId === parentId)
    expect(legs(entry.id)).toHaveLength(2)
    expect(legs(pending.id)).toHaveLength(2)
    expect(env.gateway.setProtection(id, PERP, { stopLoss: '100' }, 'ui')).toMatchObject({ ok: false })
    expect(env.gateway.setProtection(id, PERP, { stopLoss: '92' }, 'ui')).toMatchObject({ ok: true })
    const stop = legs(entry.id).find((row) => row.type === 'stop')!
    expect(stop.stopPrice).toBe('92')
    expect(env.gateway.amend(stop.id, { stopPrice: '101' }, 'ui')).toMatchObject({ ok: false })
    expect(env.gateway.amend(stop.id, { stopPrice: '93' }, 'ui')).toMatchObject({ ok: true })
    expect(legs(pending.id).find((row) => row.type === 'stop')?.stopPrice).toBe('60')
    expect(env.orders().filter((row) => row.type === 'stop')).toHaveLength(2)
    const reduce = () => {
      expect(env.gateway.place({ ...sell(id, PERP, '1'), reduceOnly: true }, 'ui')).toMatchObject({ ok: true })
      env.print(PERP, 100)
    }
    reduce()
    expect(legs(entry.id).map((row) => row.qty)).toEqual(['1', '1'])
    reduce()
    expect(legs(entry.id).map((row) => row.state)).toEqual(['canceled', 'canceled'])
    expect(legs(pending.id).every((row) => row.state !== 'canceled')).toBe(true)
    env.print(PERP, 111)
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((row) => !dec(row.qty).isZero()),
    ).toEqual([])
  })

  it('挂着的只减仓限价单，成交前仓位被别的单平掉了一部分：数量压到剩下的仓位，不会开出反向仓位', async () => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(PERP, 100)
    expect(env.gateway.place(buy(id, PERP, '2'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(env.ledger.derive().positions(id)[0]).toMatchObject({ qty: '2' })
    expect(env.gateway.place({ ...sell(id, PERP, '2', '110'), reduceOnly: true }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.place(sell(id, PERP, '1.5'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(env.ledger.derive().positions(id)[0]).toMatchObject({ qty: '0.5' })
    env.print(PERP, 111)
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((row) => !dec(row.qty).isZero()),
    ).toEqual([])
    const resting = env.orders().find((order) => order.price === '110')!
    expect(resting).toMatchObject({ state: 'filled', qty: '0.5', filledQty: '0.5' })
  })

  it('只减仓的止盈已经占满仓位，再下平仓向的止损：止损不被挤掉，触发后仓位归零，不反向', async () => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(PERP, 100)
    env.gateway.place(buy(id, PERP, '2'), 'ui')
    env.print(PERP, 100)
    expect(env.gateway.place({ ...sell(id, PERP, '2', '110'), reduceOnly: true }, 'ui')).toMatchObject({ ok: true })
    const stops = ['95', '94'].map((stopPrice) =>
      env.gateway.place({ ...sell(id, PERP, '2'), type: 'stop', stopPrice }, 'ui'),
    )
    for (const stop of stops) expect(stop).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(env.orders().filter((order) => order.state === 'working')).toHaveLength(3)
    // 一笔跳空同时穿过两张
    env.print(PERP, 93)
    env.print(PERP, 111)
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((row) => !dec(row.qty).isZero()),
    ).toEqual([])
  })

  it('现货：独立止损和持仓止损都到价，卖出的不超过买入的', async () => {
    const env = await setup()
    const id = env.open('crypto', '1000000')
    env.print(COIN, 100)
    env.gateway.place(buy(id, COIN, '2'), 'ui')
    env.print(COIN, 100)
    expect(env.gateway.place({ ...sell(id, COIN, '2'), type: 'stop', stopPrice: '90' }, 'ui')).toMatchObject({
      ok: true,
    })
    expect(env.gateway.setProtection(id, COIN, { stopLoss: '95' }, 'ui')).toMatchObject({ ok: true })
    env.print(COIN, 94)
    env.print(COIN, 89)
    const sold = env.trades().filter((trade) => trade.side === 'sell')
    expect(sold.reduce((sum, trade) => sum + Number(trade.qty), 0)).toBeLessThanOrEqual(2)
    expect(sold.length).toBeGreaterThan(0)
  })

  it('持仓止盈占满了保护额度：撤掉部分成交的入场单，它的止损还留着，触发后平得掉', async () => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(PERP, 100)
    env.gateway.place(buy(id, PERP, '2'), 'ui')
    env.print(PERP, 100)
    expect(env.gateway.setProtection(id, PERP, { takeProfit: '110' }, 'ui')).toMatchObject({ ok: true })
    const entry = env.gateway.place({ ...buy(id, PERP, '2', '100'), stopLoss: '95' }, 'ui')
    if (!entry.ok) throw new Error(why(entry))
    env.batch(PERP, [{ price: 99, amount: 1 }])
    expect(env.gateway.place(sell(id, PERP, '1'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 102)
    env.gateway.setLocked(true)
    env.gateway.cancelAll(id, undefined, 'ui')
    const stop = () => env.orders().find((order) => order.type === 'stop')!
    expect(env.orders().find((order) => order.id === entry.id)?.state).toBe('canceled')
    expect(stop()).toMatchObject({ state: 'working', qty: '1' })
    env.print(PERP, 89)
    expect(env.ledger.derive().positions(id)[0]).toMatchObject({ qty: '1' })
  })

  it.each([true, false])('旧止盈（%s）不挤小别的止损：急停撤掉余单后止损还是 2，触发后只剩 1', async (withTake) => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(PERP, 100)
    env.gateway.place(buy(id, PERP, '2'), 'ui')
    env.print(PERP, 100)
    if (withTake) expect(env.gateway.setProtection(id, PERP, { takeProfit: '110' }, 'ui')).toMatchObject({ ok: true })
    const entry = env.gateway.place({ ...buy(id, PERP, '3', '100'), stopLoss: '95' }, 'ui')
    if (!entry.ok) throw new Error(why(entry))
    env.batch(PERP, [{ price: 99, amount: 2 }])
    expect(env.gateway.place(sell(id, PERP, '1'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 102)
    env.gateway.setLocked(true)
    env.gateway.cancelAll(id, undefined, 'ui')
    expect(env.orders().find((order) => order.type === 'stop')).toMatchObject({ state: 'working', qty: '2' })
    env.print(PERP, 89)
    expect(env.ledger.derive().positions(id)[0]).toMatchObject({ qty: '1' })
  })

  it('锁着时换档：两张止损加起来比仓位大，按仓位算覆盖量，盖满仓位就放行', async () => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(PERP, 100)
    env.gateway.place(buy(id, PERP, '2'), 'ui')
    env.print(PERP, 100)
    const level = (qty: string, stopLoss: string) => ({ qty, takeProfit: '110', stopLoss })
    const replace = (positionQty: string, levels: ReturnType<typeof level>[]) => {
      const live = env.orders().filter((order) => order.state === 'working')
      const expectedExits = live.map(({ id: order, rev }) => ({ id: order, rev }))
      return env.gateway.setProtection(id, PERP, { positionQty, expectedExits, levels }, 'ui')
    }
    expect(replace('2', [level('1', '95'), level('1', '90')])).toMatchObject({ ok: true })
    env.gateway.place(sell(id, PERP, '0.5'), 'ui')
    env.print(PERP, 100)
    env.gateway.setLocked(true)
    expect(replace('1.5', [level('1', '95')])).toMatchObject({ ok: false, code: 'locked' })
    expect(replace('1.5', [level('1.5', '95')])).toMatchObject({ ok: true })
  })

  it('仓位已经没了：挂着的只减仓单撤掉，不成交', async () => {
    const env = await setup()
    const id = env.open('crypto')
    env.print(PERP, 100)
    expect(env.gateway.place(buy(id, PERP, '1'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(env.gateway.place({ ...sell(id, PERP, '1', '110'), reduceOnly: true }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.place(sell(id, PERP, '1'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    env.print(PERP, 111)
    expect(env.trades()).toHaveLength(2)
    expect(env.orders().find((order) => order.price === '110')).toMatchObject({ state: 'canceled' })
  })
})

describe('带着止盈止损平仓', () => {
  const live = (env: Awaited<ReturnType<typeof setup>>) =>
    env.orders().filter((row) => row.state === 'working' || row.state === 'partial')
  const net = (env: Awaited<ReturnType<typeof setup>>, id: string) => env.ledger.derive().positions(id)[0]?.qty
  /** 买进 qty，再在仓位上挂止盈 110、止损 90。 */
  async function guarded(qty = '0.5', instrument = PERP, decorate?: GatewayDeps['decorateVenue']) {
    const env = await setup(decorate)
    const id = env.open('crypto')
    env.print(instrument, 100)
    expect(env.gateway.place(buy(id, instrument, qty), 'ui')).toMatchObject({ ok: true })
    env.print(instrument, 100)
    expect(env.gateway.setProtection(id, instrument, { takeProfit: '110', stopLoss: '90' }, 'ui')).toMatchObject({
      ok: true,
    })
    return { env, id }
  }

  it('只减仓的市价单不被没到价的止盈止损挤掉：平 0.2 剩 0.3，再全平剩 0，挂单也清干净', async () => {
    const { env, id } = await guarded()
    expect(env.gateway.place({ ...sell(id, PERP, '0.2'), reduceOnly: true }, 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(net(env, id)).toBe('0.3')
    expect(live(env).map((row) => row.qty)).toEqual(['0.3', '0.3'])
    expect(env.gateway.place({ ...sell(id, PERP, '0.3'), reduceOnly: true }, 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(net(env, id)).toBe('0')
    expect(live(env)).toEqual([])
  })

  it('平仓单成交以前止盈止损一直挂着，成交完才撤；只成交一部分时止损缩到剩下的仓位', async () => {
    const { env, id } = await guarded('3')
    expect(env.gateway.close(id, PERP, 'ui')).toMatchObject({ ok: true })
    expect(live(env).map((row) => row.type)).toEqual(['limit', 'stop', 'market'])
    env.batch(PERP, [{ price: 100, amount: 1 }])
    expect(net(env, id)).toBe('2')
    expect(live(env).map((row) => [row.type, row.qty])).toEqual([
      ['limit', '2'],
      ['stop', '2'],
      ['market', '3'],
    ])
    env.print(PERP, 100)
    expect(net(env, id)).toBe('0')
    expect(live(env)).toEqual([])
  })

  it('平仓单被场所拒：说清原因，止盈止损原样挂着', async () => {
    const { env, id } = await guarded('1', PERP, (venue) => ({
      ...venue,
      submit: (order, account) =>
        order.type === 'market' && order.side === 'sell'
          ? { ok: false, code: 'venue', message: { id: 'test.busy', message: '交易所忙' } }
          : venue.submit(order, account),
    }))
    const result = env.gateway.close(id, PERP, 'ui')
    expect(result.ok ? '' : why(result)).toContain('交易所忙')
    env.print(PERP, 100)
    expect(net(env, id)).toBe('1')
    expect(live(env).map((row) => row.type)).toEqual(['limit', 'stop'])
  })

  it('平仓单与止损挤在同一批行情里：只平一次，不开反向仓', async () => {
    const { env, id } = await guarded('1')
    expect(env.gateway.close(id, PERP, 'ui')).toMatchObject({ ok: true })
    env.batch(PERP, [{ price: 89 }, { price: 88 }])
    expect(net(env, id)).toBe('0')
    // 没轮到的平仓单在下一笔行情时发现没有仓位可平，自己撤
    env.print(PERP, 88)
    expect(net(env, id)).toBe('0')
    expect(live(env)).toEqual([])
  })

  it('不能做空的现货：止盈止损不占可卖数量，票据平仓与 × 都平得掉', async () => {
    for (const how of ['ticket', 'close'] as const) {
      const { env, id } = await guarded('1', COIN)
      const result =
        how === 'close'
          ? env.gateway.close(id, COIN, 'ui')
          : env.gateway.place({ ...sell(id, COIN, '1'), reduceOnly: true }, 'ui')
      expect(result).toMatchObject({ ok: true })
      env.print(COIN, 100)
      expect(net(env, id)).toBe('0')
      expect(live(env)).toEqual([])
    }
  })

  it('A 股模拟盘：止盈止损不占可卖数量，次日一次平掉', async () => {
    const env = await setup()
    const id = env.open('ashare')
    expect(env.gateway.place(buy(id, STOCK, '100'), 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 10)
    expect(env.gateway.setProtection(id, STOCK, { takeProfit: '10.8', stopLoss: '9.2' }, 'ui')).toMatchObject({
      ok: true,
    })
    env.nextDay()
    expect(env.gateway.close(id, STOCK, 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 10)
    expect(net(env, id)).toBe('0')
    expect(live(env)).toEqual([])
  })
})

describe('A 股模拟盘', () => {
  it.each([
    ['50', false],
    ['100', true],
    ['300', true],
  ] as const)('350 股已挂零头后再卖 %s 股', async (qty, ok) => {
    const env = await setup()
    const id = env.open('ashare')
    const entry = env.gateway.place(buy(id, STOCK, '400', '10'), 'ui')
    if (!entry.ok) throw new Error(why(entry))
    env.batch(STOCK, [{ price: 10, amount: 350 }])
    expect(env.gateway.cancel(entry.id!, 'ui').ok).toBe(true)
    env.nextDay()
    const first = env.gateway.place(sell(id, STOCK, '50', '10.5'), 'ui')
    if (!first.ok) throw new Error(why(first))
    expect(env.gateway.amend(first.id!, { qty: '150' }, 'ui').ok).toBe(true)
    expect(env.gateway.amend(first.id!, { qty: '50' }, 'ui').ok).toBe(true)
    expect(env.gateway.place(sell(id, STOCK, qty, '10.5'), 'ui').ok).toBe(ok)
  })

  it('部分成交留下的 50 股仍属于原卖单', async () => {
    const env = await setup()
    const id = env.open('ashare')
    expect(env.gateway.place(buy(id, STOCK, '200'), 'ui').ok).toBe(true)
    env.print(STOCK, 10)
    env.nextDay()
    expect(env.gateway.place(sell(id, STOCK, '100', '10.5'), 'ui').ok).toBe(true)
    env.batch(STOCK, [{ price: 10.5, amount: 50 }])
    expect(env.orders().find((o) => o.side === 'sell')).toMatchObject({ state: 'partial', filledQty: '50' })
    expect(env.gateway.place(sell(id, STOCK, '50', '10.5'), 'ui').ok).toBe(false)
  })

  it('不能把主板买单从 100 改成 49 股', async () => {
    const env = await setup()
    const entry = env.gateway.place(buy(env.open('ashare'), STOCK, '100', '10'), 'ui')
    if (!entry.ok) throw new Error(why(entry))
    expect(env.gateway.amend(entry.id!, { qty: '49' }, 'ui').ok).toBe(false)
    expect(env.orders()[0].qty).toBe('100')
  })
  it('市价买 100 股：下一笔行情成交，佣金有 5 元下限、过户费另记；当天卖被 T+1 拒，次日能卖，卖出收印花税', async () => {
    const env = await setup()
    const id = env.open('ashare')
    {
      const r = env.gateway.place(buy(id, STOCK, '100'), 'ui')
      if (!r.ok) throw new Error(JSON.stringify(r))
    }
    env.print(STOCK, 10)
    expect(env.trades()).toHaveLength(1)
    expect(env.trades()[0]).toMatchObject({ side: 'buy', qty: '100', price: '10' })
    expect(env.trades()[0].fees).toEqual([
      { kind: 'commission', amount: '5', currency: 'CNY' },
      { kind: 'exchange', amount: '0.01', currency: 'CNY' },
    ])
    expect(env.ledger.derive().positions(id)[0]).toMatchObject({ qty: '100' })

    expect(env.gateway.place(sell(id, STOCK, '100'), 'ui')).toMatchObject({ ok: false, code: 'position' })

    env.nextDay()
    expect(env.gateway.place(sell(id, STOCK, '100'), 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 10.5)
    expect(env.trades()).toHaveLength(2)
    expect(env.trades()[1].fees.map((fee) => fee.kind)).toEqual(['commission', 'tax', 'exchange'])
    expect(env.trades()[1].fees[1]).toMatchObject({ kind: 'tax', amount: '0.525' })
  })

  it('当天又买了一笔，全平被 T+1 拒：原来挂的止损还在', async () => {
    const env = await setup()
    const id = env.open('ashare')
    expect(env.gateway.place(buy(id, STOCK, '100'), 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 10)
    env.nextDay()
    const stop = { ...sell(id, STOCK, '100'), type: 'stop' as const, stopPrice: '9.5' }
    expect(env.gateway.place(stop, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.place(buy(id, STOCK, '100'), 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 10)
    expect(env.gateway.close(id, STOCK, 'ui')).toMatchObject({ ok: false, code: 'position' })
    expect(env.orders().filter((order) => order.state === 'working')).toMatchObject([{ stopPrice: '9.5' }])
  })

  it('封在涨停价上，买单排队不成交；价格打开以后到价成交；限价单穿价才成交', async () => {
    const env = await setup()
    const id = env.open('ashare')
    expect(env.gateway.place(buy(id, STOCK, '100', '11'), 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 11)
    env.print(STOCK, 11)
    expect(env.trades()).toHaveLength(0)
    env.print(STOCK, 10.9)
    expect(env.trades()).toHaveLength(1)
    expect(env.trades()[0].price).toBe('10.9')

    expect(env.gateway.place(buy(id, STOCK, '100', '10'), 'ui')).toMatchObject({ ok: true })
    env.print(STOCK, 10.2)
    expect(env.trades()).toHaveLength(1)
    env.print(STOCK, 9.9)
    expect(env.trades()).toHaveLength(2)
  })

  it('不收单的时段、不够一手、超出涨跌停都按 A 股规则拒', async () => {
    const env = await setup()
    const id = env.open('ashare')
    expect(env.gateway.place(buy(id, STOCK, '50'), 'ui')).toMatchObject({ ok: false })
    expect(env.gateway.place(buy(id, STOCK, '100', '11.5'), 'ui')).toMatchObject({ ok: false })
    env.setPhase('closed')
    expect(env.gateway.place(buy(id, STOCK, '100'), 'ui')).toMatchObject({ ok: false, code: 'venue' })
  })
})

describe('加密模拟盘', () => {
  it('市价、限价、止损单都能成交，按 taker 0.1% 记佣金；持仓上的止盈止损到价成交', async () => {
    const env = await setup()
    const id = env.open('crypto', '10000')
    {
      const r = env.gateway.place(buy(id, COIN, '1'), 'ui')
      if (!r.ok) throw new Error(JSON.stringify(r))
    }
    env.print(COIN, 100)
    expect(env.trades()[0]).toMatchObject({ side: 'buy', qty: '1', price: '100' })
    expect(env.trades()[0].fees).toEqual([{ kind: 'commission', amount: '0.1', currency: 'USDT' }])

    expect(env.gateway.place(sell(id, COIN, '1', '110'), 'ui')).toMatchObject({ ok: true })
    env.print(COIN, 105)
    expect(env.trades()).toHaveLength(1)
    env.print(COIN, 111)
    expect(env.trades()).toHaveLength(2)
    expect(env.trades()[1]).toMatchObject({ side: 'sell', price: '110', liquidity: 'maker' })

    expect(
      env.gateway.place({ account: id, instrument: COIN, side: 'buy', type: 'stop', qty: '1', stopPrice: '120' }, 'ui'),
    ).toMatchObject({ ok: true })
    env.print(COIN, 119)
    expect(env.trades()).toHaveLength(2)
    env.print(COIN, 121)
    expect(env.trades()).toHaveLength(3)

    expect(env.gateway.setProtection(id, COIN, { takeProfit: '130', stopLoss: '115' }, 'ui')).toMatchObject({
      ok: true,
    })
    env.print(COIN, 131)
    expect(env.trades()).toHaveLength(4)
    expect(env.trades()[3]).toMatchObject({ side: 'sell', price: '130' })
    expect(env.orders().filter((order) => order.state === 'working')).toHaveLength(0)
  })

  it('现货自己挂的只减仓止损不挡平仓；永续触发了没成交的只减仓止损限价也不挤掉平仓', async () => {
    const env = await setup()
    const id = env.open('crypto', '10000')
    const stops = [
      [COIN, { type: 'stop', stopPrice: '95' }],
      [PERP, { type: 'stop_limit', stopPrice: '95', price: '94' }],
    ] as const
    for (const [instrument, kind] of stops) {
      expect(env.gateway.place(buy(id, instrument, '2'), 'ui')).toMatchObject({ ok: true })
      env.print(instrument, 100)
      const stop = { account: id, instrument, side: 'sell' as const, qty: '2', reduceOnly: true, ...kind }
      expect(env.gateway.place(stop, 'ui')).toMatchObject({ ok: true })
      if (instrument === PERP) env.print(instrument, 90)
      expect(env.gateway.close(id, instrument, 'ui')).toMatchObject({ ok: true })
      env.print(instrument, instrument === PERP ? 89 : 99)
    }
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((row) => row.qty !== '0'),
    ).toEqual([])
    expect(env.orders().filter((order) => order.state === 'working')).toEqual([])
  })

  it('反手刚好成交到空仓时点平仓：剩下的撤掉，停在空仓', async () => {
    const env = await setup()
    const id = env.open('crypto', '10000')
    expect(env.gateway.place(buy(id, PERP, '3'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(env.gateway.reverse(id, PERP, 'ui')).toMatchObject({ ok: true })
    env.batch(PERP, [{ price: 100, amount: 3 }])
    expect(env.orders().at(-1)).toMatchObject({ state: 'partial', filledQty: '3' })
    expect(env.gateway.close(id, PERP, 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    expect(env.trades()).toHaveLength(2)
  })

  it('手挂了只减仓止损，再下只减仓市价单照样能平', async () => {
    const env = await setup()
    const id = env.open('crypto', '10000')
    expect(env.gateway.place(buy(id, PERP, '3'), 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 100)
    const reduce = { ...sell(id, PERP, '3'), reduceOnly: true }
    expect(env.gateway.place({ ...reduce, type: 'stop', stopPrice: '95' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.place(reduce, 'ui')).toMatchObject({ ok: true })
    env.print(PERP, 90)
    expect(env.ledger.derive().positions(id)[0]?.qty ?? '0').toBe('0')
  })

  it('永续：改杠杆、保证金模式记在模拟盘账户上（以前台账只许交易所 / 回放 / 实盘账户记，模拟盘被拒）', async () => {
    const env = await setup()
    const id = env.open('crypto', '10000')
    expect(env.gateway.setLeverage(id, PERP, 10, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.setMarginMode(id, PERP, 'isolated', 'ui')).toMatchObject({ ok: true })
    expect(env.account(id).margin).toEqual([{ instrument: PERP, mode: 'isolated', leverage: 10 }])
  })

  it('交易锁锁着下单被拒；账户风控超限被拒', async () => {
    const env = await setup()
    const id = env.open('crypto', '10000')
    env.gateway.setLocked(true)
    expect(env.gateway.place(buy(id, COIN, '1'), 'ui')).toMatchObject({ ok: false, code: 'locked' })
    env.gateway.setLocked(false)

    const limited = env.gateway.risk.action({
      type: 'limit.set',
      limit: { kind: 'maxTrades', accountId: id, value: '1', action: 'reduceOnly', lossThreshold: null },
      confirmed: true,
    })
    expect(limited.ok).toBe(true)
    {
      const r = env.gateway.place(buy(id, COIN, '1'), 'ui')
      if (!r.ok) throw new Error(JSON.stringify(r))
    }
    env.print(COIN, 100)
    expect(env.gateway.place(buy(id, COIN, '1'), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('重置：挂单撤掉，持仓与成交清空，资金回初始，账户上记重置次数', async () => {
    const env = await setup()
    const id = env.open('crypto', '10000')
    expect(env.gateway.place(buy(id, COIN, '2'), 'ui')).toMatchObject({ ok: true })
    env.print(COIN, 100)
    expect(env.gateway.place(buy(id, COIN, '1', '50'), 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.resetPaperAccount(id)).toMatchObject({ ok: true })
    expect(env.trades()).toHaveLength(0)
    expect(env.orders().filter((order) => order.state === 'working')).toHaveLength(0)
    expect(
      env.ledger
        .derive()
        .positions(id)
        .filter((row) => row.qty !== '0'),
    ).toHaveLength(0)
    expect(env.ledger.derive().summary(id)?.balance).toBe('10000')
    expect(env.account(id).paper).toMatchObject({ resets: 1 })
    expect(env.account(id).paper?.lastResetAt).toBeGreaterThan(0)
    env.print(COIN, 40)
    expect(env.trades()).toHaveLength(0)
  })
})

describe('模拟盘随单出场腿的版本号（#3320）', () => {
  it.each([{ stopLoss: '90' }, { takeProfit: '120' }, { takeProfit: '120', stopLoss: '90' }])(
    '行情跳动但单子没变时 rev 不动，按点开时的版本仍能换保护：%o',
    async (exits) => {
      const env = await setup()
      const id = env.open('crypto')
      expect(env.gateway.place({ ...buy(id, PERP, '1'), ...exits }, 'ui').ok).toBe(true)
      env.print(PERP, 100)
      await env.ledger.flush()
      const resting = () => env.orders().filter((order) => order.state === 'working')
      const versions = () => resting().map(({ id, rev }) => ({ id, rev }))
      const seen = versions()
      expect(seen).toHaveLength(Object.keys(exits).length)
      for (const price of [101, 99, 102]) env.print(PERP, price)
      await env.ledger.flush()
      expect(versions()).toEqual(seen)
      const levels = [{ qty: '1', takeProfit: '130', stopLoss: '95' }]
      expect(env.gateway.setProtection(id, PERP, { levels, positionQty: '1', expectedExits: seen }, 'ui').ok).toBe(true)
    },
  )
})

describe('A 股 T+1：今天买的股当天不触发止盈止损（#3490）', () => {
  async function held(protect: { takeProfit?: string; stopLoss?: string }, old = false) {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    const enter = (extra: object) => {
      const placed = env.gateway.place({ ...buy(id, STOCK, '100'), ...extra }, 'ui')
      expect(placed.ok, JSON.stringify(placed)).toBe(true)
      env.print(STOCK, 10)
    }
    if (old) {
      enter({})
      env.nextDay()
      env.print(STOCK, 10)
      enter({})
      expect(env.gateway.setProtection(id, STOCK, protect, 'ui').ok).toBe(true)
    } else enter(protect)
    const sells = () => env.trades().filter((trade) => trade.side === 'sell')
    const exits = () =>
      env.orders().filter((order) => order.side === 'sell' && ['working', 'partial'].includes(order.state))
    return { ...env, id, sells, exits }
  }

  it('当天到止损价不触发、不成交；第二天还在线下就卖', async () => {
    const env = await held({ stopLoss: '9.5' })
    env.print(STOCK, 9.4)
    env.print(STOCK, 9.3)
    expect(env.sells()).toEqual([])
    expect(env.exits()).toMatchObject([{ state: 'working', filledQty: '0' }])
    expect(env.exits()[0]!.triggered).not.toBe(true)
    env.nextDay()
    env.print(STOCK, 9.2)
    expect(env.sells()).toMatchObject([{ qty: '100', price: '9.2' }])
  })

  it('当天跌破、第二天回到线上：继续拿着，再跌破才卖', async () => {
    const env = await held({ stopLoss: '9.5' })
    env.print(STOCK, 9.4)
    env.nextDay()
    env.print(STOCK, 9.8)
    expect(env.sells()).toEqual([])
    env.print(STOCK, 9.5)
    expect(env.sells()).toMatchObject([{ qty: '100', price: '9.5' }])
  })

  it('当天到止盈价不成交，第二天到价才卖', async () => {
    const env = await held({ takeProfit: '10.5' })
    env.print(STOCK, 10.6)
    env.nextDay()
    env.print(STOCK, 10.2)
    expect(env.sells()).toEqual([])
    env.print(STOCK, 10.6)
    expect(env.sells()).toMatchObject([{ qty: '100' }])
  })

  it('昨天和今天各买 100：当天只卖昨天的，今天的留到第二天按当时价判断', async () => {
    const env = await held({ stopLoss: '9.5' }, true)
    env.print(STOCK, 9.4)
    env.print(STOCK, 9.3)
    expect(env.sells()).toMatchObject([{ qty: '100', price: '9.4' }])
    env.nextDay()
    env.print(STOCK, 9.8)
    expect(env.sells()).toHaveLength(1)
    env.print(STOCK, 9.4)
    expect(env.sells().map((trade) => trade.qty)).toEqual(['100', '100'])
    expect(env.exits()).toEqual([])
  })

  it('一批行情里先买进再跌破止损：同一批里也不卖', async () => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    expect(env.gateway.place({ ...buy(id, STOCK, '100'), stopLoss: '9.5' }, 'ui').ok).toBe(true)
    env.batch(STOCK, [{ price: 10 }, { price: 9.4 }, { price: 9.3 }])
    expect(env.trades()).toMatchObject([{ side: 'buy', qty: '100' }])
  })
  it('能卖的没卖完：触发过的止损下一笔接着卖，不用再等到价', async () => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    expect(env.gateway.place({ ...buy(id, STOCK, '200'), stopLoss: '9.5' }, 'ui').ok).toBe(true)
    env.print(STOCK, 10)
    env.nextDay()
    env.batch(STOCK, [{ price: 9.4, amount: 100 }])
    expect(env.trades().filter((trade) => trade.side === 'sell')).toMatchObject([{ qty: '100' }])
    env.print(STOCK, 9.8)
    expect(env.trades().filter((trade) => trade.side === 'sell')).toMatchObject([{ price: '9.4' }, { price: '9.8' }])
  })
  // 昨天 200、今天 100，止损 9.5；当天最后一笔触发了但旧股没卖完，第二天价格回升
  async function mixed(extra: { takeProfit?: string } = {}) {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    expect(env.gateway.place(buy(id, STOCK, '200'), 'ui').ok).toBe(true)
    env.print(STOCK, 10)
    env.nextDay()
    env.print(STOCK, 10)
    expect(env.gateway.place(buy(id, STOCK, '100'), 'ui').ok).toBe(true)
    env.print(STOCK, 10.2)
    expect(env.gateway.setProtection(id, STOCK, { stopLoss: '9.5', ...extra }, 'ui').ok).toBe(true)
    env.batch(STOCK, [{ price: 9.4, amount: 100 }])
    const sells = () =>
      env
        .trades()
        .filter((trade) => trade.side === 'sell')
        .map((trade) => [trade.price, trade.qty])
    expect(sells()).toEqual([['9.4', '100']])
    env.nextDay()
    return { ...env, sells }
  }

  it('旧股当天没卖完、第二天回升：都不卖，再跌破才一起卖', async () => {
    const env = await mixed()
    env.print(STOCK, 9.8)
    env.print(STOCK, 9.9)
    expect(env.sells()).toEqual([['9.4', '100']])
    env.print(STOCK, 9.5)
    expect(env.sells().at(-1)).toEqual(['9.5', '200'])
    expect(env.sells()).toHaveLength(2)
  })

  it.each(['一批', '分两批'])('第二天先止盈一部分再回落：%s 传，卖出都一样', async (how) => {
    const env = await mixed({ takeProfit: '10.5' })
    const prints = [
      { price: 10.6, amount: 100 },
      { price: 9.8, amount: 1000 },
    ]
    if (how === '一批') env.batch(STOCK, prints)
    else for (const item of prints) env.batch(STOCK, [item])
    expect(env.sells()).toEqual([
      ['9.4', '100'],
      ['10.5', '100'],
    ])
  })

  it('旧股当天没卖完、第二天还在线下：全部一起卖', async () => {
    const env = await mixed()
    env.print(STOCK, 9.3)
    expect(env.sells()).toEqual([
      ['9.4', '100'],
      ['9.3', '200'],
    ])
  })
  it('两张随单止损当天没卖完，第二天回升：都不卖，再跌破才卖', async () => {
    const env = await setup()
    const id = env.open('ashare')
    const enter = (qty: string) => {
      expect(env.gateway.place({ ...buy(id, STOCK, qty), stopLoss: '9.5' }, 'ui').ok).toBe(true)
      env.print(STOCK, 10)
    }
    env.print(STOCK, 10)
    enter('200')
    env.nextDay()
    env.print(STOCK, 10)
    enter('100')
    env.batch(STOCK, [{ price: 9.4, amount: 100 }])
    env.nextDay()
    env.batch(STOCK, [{ price: 9.8, amount: 200 }])
    env.print(STOCK, 9.9)
    const sells = () =>
      env
        .trades()
        .filter((trade) => trade.side === 'sell')
        .map((trade) => [trade.price, trade.qty])
    expect(sells()).toEqual([['9.4', '100']])
    env.print(STOCK, 9.5)
    expect(sells().slice(1)).toEqual([
      ['9.5', '100'],
      ['9.5', '100'],
    ])
  })

  it('保本：止损设在开仓价，当天回落不卖，第二天在上面不卖，回到开仓价才卖', async () => {
    const env = await held({})
    env.print(STOCK, 10.2)
    expect(env.gateway.setProtection(env.id, STOCK, { stopLoss: '10' }, 'ui').ok).toBe(true)
    env.print(STOCK, 9.9)
    env.nextDay()
    env.print(STOCK, 10.3)
    expect(env.sells()).toEqual([])
    env.print(STOCK, 10)
    expect(env.sells()).toMatchObject([{ qty: '100', price: '10' }])
  })
  it('入场单昨天只成交一部分、今天补齐：昨天的触发不带到今天', async () => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10.2)
    expect(env.gateway.place({ ...buy(id, STOCK, '300', '10'), stopLoss: '9.5' }, 'ui').ok).toBe(true)
    expect(env.gateway.place({ ...buy(id, STOCK, '200'), stopLoss: '9.5' }, 'ui').ok).toBe(true)
    env.batch(STOCK, [{ price: 10.2, amount: 1000 }])
    env.nextDay()
    env.batch(STOCK, [{ price: 9.4, amount: 100 }])
    env.nextDay()
    env.batch(STOCK, [{ price: 9.8, amount: 1000 }])
    env.batch(STOCK, [{ price: 9.8, amount: 1000 }])
    const sold = () =>
      env
        .trades()
        .filter((trade) => trade.side === 'sell')
        .reduce((sum, trade) => sum + Number(trade.qty), 0)
    expect(sold()).toBe(0)
    env.print(STOCK, 9.5)
    expect(sold()).toBe(300)
  })

  it.each([10, 9.4])('止损限价单昨天到过 %d：今天重新触发按今天的盘口成交，价一样', async (yesterday) => {
    const env = await held({})
    env.nextDay()
    env.print(STOCK, 10)
    const stop = { ...sell(env.id, STOCK, '100', '9.5'), type: 'stop_limit' as const, stopPrice: '9.8' }
    expect(env.gateway.place(stop, 'ui').ok).toBe(true)
    env.print(STOCK, yesterday)
    env.nextDay()
    env.print(STOCK, 10)
    expect(env.sells()).toEqual([])
    expect(env.exits()[0]!.crossing).toBeUndefined()
    env.print(STOCK, 9.7)
    expect(env.sells()).toMatchObject([{ price: '9.7', qty: '100' }])
  })

  // 随机的入场单（都带 9.5 止损、10.5 止盈）、成交量、跨日，逐笔对两条规则：
  // 到价时最多卖昨天以前买的，量够就卖光；没到价时最多接着卖当天上次到止损价没卖完的。
  it.each(Array.from({ length: 60 }, (_, seed) => seed + 1))('随机行情下不多卖也不漏卖（种子 %i）', async (seed) => {
    let state = seed * 2654435761
    const pick = <T>(items: readonly T[]): T => {
      state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
      return items[(state >>> 8) % items.length]!
    }
    const env = await setup()
    const id = env.open('ashare', '10000000')
    env.print(STOCK, 10)
    let last = 10
    /** 昨天以前买的还剩多少、今天买了多少、当天到过止损价还没卖完的有多少。 */
    let old = 0
    let today = 0
    let carried = 0
    let seen = 0
    const log: string[] = []
    for (let step = 0; step < 80; step++) {
      const action = pick(['print', 'print', 'limit', 'buy', 'day'] as const)
      if (action === 'day') {
        env.nextDay()
        old += today
        today = 0
        carried = 0
        log.push('次日')
        continue
      }
      if (action !== 'print') {
        if (last <= 9.5 || last >= 10.5) continue
        const qty = pick(['100', '200', '300'])
        const order = action === 'buy' ? buy(id, STOCK, qty) : buy(id, STOCK, qty, '9.8')
        const placed = env.gateway.place({ ...order, stopLoss: '9.5', takeProfit: '10.5' }, 'ui')
        expect(placed.ok, JSON.stringify(placed)).toBe(true)
        log.push(`${action} ${qty}`)
        continue
      }
      last = pick([9.4, 9.6, 10, 10.6])
      const amount = pick([100, 100, 200, 300, 500, 1e12])
      env.batch(STOCK, [{ price: last, amount }])
      const trades = env.trades().slice(seen)
      seen += trades.length
      const sum = (side: string) =>
        trades.filter((trade) => trade.side === side).reduce((total, trade) => total + Number(trade.qty), 0)
      const sold = sum('sell')
      today += sum('buy')
      log.push(`${last} 量 ${amount}：买 ${sum('buy')} 卖 ${sold}`)
      const reached = last <= 9.5 || last >= 10.5
      expect(sold, log.join('；')).toBeLessThanOrEqual(reached ? old : carried)
      old -= sold
      carried = last <= 9.5 ? old : Math.min(old, carried)
      if (reached && amount === 1e12) expect(old, log.join('；')).toBe(0)
    }
  })
})

// `pnpm test:exits` 跑这一组：两个市场走同一套步骤，数字都是手算的。
describe('止盈止损验收', () => {
  const MARKETS = [
    { name: 'A 股', market: 'ashare', instrument: STOCK, qty: '200', open: 10, unit: 0.01 },
    { name: '永续', market: 'crypto', instrument: PERP, qty: '2', open: 100, unit: 0.1 },
  ] as const
  type Market = (typeof MARKETS)[number]
  const at = (m: Market, steps: number) => (m.open + steps * m.unit).toFixed(2)
  const ticks = (m: Market, steps: number) => String(Math.round((steps * m.unit) / 0.01))

  type Env = Pick<Awaited<ReturnType<typeof setup>>, 'orders' | 'ledger'>
  const live = (env: Env) => env.orders().filter((order) => ['working', 'partial'].includes(order.state))
  const net = (env: Env, id: string) => env.ledger.derive().positions(id)[0]?.qty ?? '0'

  async function hold(m: Market, nextDay = true) {
    const env = await setup()
    const id = env.open(m.market)
    env.print(m.instrument, m.open)
    expect(env.gateway.place(buy(id, m.instrument, m.qty), 'ui').ok).toBe(true)
    env.print(m.instrument, m.open)
    expect(net(env, id)).toBe(m.qty)
    if (nextDay) env.nextDay()
    env.print(m.instrument, m.open)
    const protect = (input: Parameters<typeof env.gateway.setProtection>[2]) =>
      env.gateway.setProtection(id, m.instrument, input, 'ui')
    const stop = () => env.orders().find((order) => order.type === 'stop' && order.state === 'working')
    const print = (steps: number) => env.print(m.instrument, Number(at(m, steps)))
    return { ...env, id, protect, stop, print }
  }
  const same = (actual: string | null | undefined, expected: string) => expect(Number(actual)).toBe(Number(expected))

  describe.each(MARKETS)('$name', (m) => {
    it('移动止损：每涨满一步上移一次，回落不下移，跌破卖光', async () => {
      const env = await hold(m)
      const autoStop = { trailing: { unit: 'ticks', distance: ticks(m, 20), step: ticks(m, 10) } } as const
      expect(env.protect({ stopLoss: at(m, -20), autoStop })).toMatchObject({ ok: true })
      env.print(9)
      same(env.stop()?.stopPrice, at(m, -20))
      env.print(30)
      const moved = env.stop()!.stopPrice!
      expect(Number(moved)).toBeGreaterThan(Number(at(m, -20)))
      expect(Number(moved)).toBeLessThanOrEqual(Number(at(m, 10)))
      env.print(15)
      same(env.stop()?.stopPrice, moved)
      env.print(-30)
      expect(net(env, env.id)).toBe('0')
      expect(live(env)).toEqual([])
    })

    it('自动保本：到触发距离移到开仓价加偏移，只移一次', async () => {
      const env = await hold(m)
      const autoStop = { breakeven: { unit: 'ticks', after: ticks(m, 10), offset: ticks(m, 1) } } as const
      expect(env.protect({ stopLoss: at(m, -20), autoStop })).toMatchObject({ ok: true })
      env.print(9)
      same(env.stop()?.stopPrice, at(m, -20))
      env.print(10)
      same(env.stop()?.stopPrice, at(m, 1))
      env.print(40)
      same(env.stop()?.stopPrice, at(m, 1))
    })

    it.each(['stopLoss', 'takeProfit'] as const)('手动改 %s 以后自动规则停下，行情再走也不动', async (key) => {
      const env = await hold(m)
      const autoStop = { trailing: { unit: 'ticks', distance: ticks(m, 20), step: ticks(m, 10) } } as const
      expect(env.protect({ takeProfit: at(m, 80), stopLoss: at(m, -20), autoStop })).toMatchObject({ ok: true })
      expect(env.protect({ [key]: key === 'stopLoss' ? at(m, -25) : at(m, 90) })).toMatchObject({ ok: true })
      const set = env.stop()!.stopPrice!
      env.print(50)
      same(env.stop()?.stopPrice, set)
      expect(env.stop()?.exit?.watching).toBe(true)
    })

    it('止盈成交后止损一起撤，不会多卖', async () => {
      const env = await hold(m)
      expect(env.protect({ takeProfit: at(m, 20), stopLoss: at(m, -20) })).toMatchObject({ ok: true })
      env.print(21)
      env.print(-40)
      expect(net(env, env.id)).toBe('0')
      expect(live(env)).toEqual([])
      expect(env.trades().filter((trade) => trade.side === 'sell')).toHaveLength(1)
    })

    it('止损写在现价上方当场拒绝，原来的保护不变', async () => {
      const env = await hold(m)
      expect(env.protect({ stopLoss: at(m, -20) })).toMatchObject({ ok: true })
      expect(env.protect({ stopLoss: at(m, 20) }).ok).toBe(false)
      same(env.stop()?.stopPrice, at(m, -20))
    })
  })

  it('A 股 T+1：买入当天跌破不卖，第二天还在线下才卖', async () => {
    const env = await hold(MARKETS[0], false)
    expect(env.protect({ stopLoss: '9.8' })).toMatchObject({ ok: true })
    env.print(-30)
    expect(net(env, env.id)).toBe('200')
    env.nextDay()
    env.print(-30)
    expect(net(env, env.id)).toBe('0')
  })

  it('A 股：跌停封死时止损卖不出去，打开才成交', async () => {
    const env = await hold(MARKETS[0])
    expect(env.protect({ stopLoss: '9.8' })).toMatchObject({ ok: true })
    env.print(-100)
    expect(net(env, env.id)).toBe('200')
    env.print(-90)
    expect(net(env, env.id)).toBe('0')
  })

  it('A 股：带止盈止损的买单不足一手、超过涨停价都拒绝，不留保护单', async () => {
    const env = await setup()
    const id = env.open('ashare')
    env.print(STOCK, 10)
    const exits = { takeProfit: '10.8', stopLoss: '9.2' }
    expect(env.gateway.place({ ...buy(id, STOCK, '150', '10'), ...exits }, 'ui').ok).toBe(false)
    expect(env.gateway.place({ ...buy(id, STOCK, '100', '11.01'), ...exits }, 'ui').ok).toBe(false)
    expect(env.orders().filter((order) => order.state === 'working')).toEqual([])
  })

  it('永续：保护单都是只减仓，人先平掉一半，触发也只卖剩下的', async () => {
    const env = await hold(MARKETS[1])
    expect(env.protect({ stopLoss: '98' })).toMatchObject({ ok: true })
    expect(env.gateway.place({ ...sell(env.id, PERP, '1'), reduceOnly: true }, 'ui').ok).toBe(true)
    env.print(0)
    expect(net(env, env.id)).toBe('1')
    env.print(-30)
    expect(net(env, env.id)).toBe('0')
  })

  it('分档：永续两档各卖各的；A 股分档当场说清只支持永续', async () => {
    const env = await hold(MARKETS[1])
    const levels = [
      { qty: '1', takeProfit: '102', stopLoss: '98' },
      { qty: '1', takeProfit: '104', stopLoss: '98' },
    ]
    expect(env.protect({ positionQty: '2', expectedExits: [], levels })).toMatchObject({ ok: true })
    env.print(21)
    expect(net(env, env.id)).toBe('1')
    env.print(41)
    expect(net(env, env.id)).toBe('0')
    expect(live(env)).toEqual([])
    const stock = await hold(MARKETS[0])
    expect(
      stock.protect({ positionQty: '200', expectedExits: [], levels: [{ qty: '100', stopLoss: '9.8' }] }),
    ).toMatchObject({ ok: false, message: { id: 'execution.levels.paperOnly' } })
  })
})

// `pnpm test:slices` 的两市场验收：永续五种单型各走一遍，A 股按设计不提供。
describe('拆单验收', () => {
  const TWAP = { kind: 'twap', szLimit: '1', pxLimit: '102', timeInterval: '5', pxSpread: '0' } as const
  const ICEBERG = { kind: 'smart_iceberg', szLimit: '1', lmtOrderNumber: '3', aggressiveness: 'radical' } as const
  const CHASE = { kind: 'chase', chaseType: 'distance', chaseVal: '0' } as const
  const PULLBACK = { kind: 'pullback', offsetMode: 'price', offset: '1' } as const
  const CLOSE = { kind: 'close_chase', offsetMode: 'price', offset: '0' } as const

  async function start(slice: NonNullable<OrderRequest['slice']>) {
    const env = await setup(undefined, '1')
    const id = env.open('crypto')
    env.print(PERP, 100)
    expect(env.gateway.place({ ...buy(id, PERP, '3', '102'), slice }, 'ui')).toMatchObject({ ok: true })
    const parent = () => env.orders().find((order) => order.slice)!
    const qty = () => Number(env.ledger.derive().positions(id)[0]?.qty ?? '0')
    return { ...env, id, parent, qty }
  }

  it('永续 TWAP：到点才放下一片，均价按每片成交算，停止后不再成交', async () => {
    const env = await start(TWAP)
    const seen = [0]
    for (let i = 0; i < 12 && env.qty() < 2; i += 1) {
      env.print(PERP, i % 2 ? 99 : 101)
      if (env.qty() !== seen.at(-1)) seen.push(env.qty())
    }
    expect(seen).toEqual([0, 1, 2])
    expect(env.parent()).toMatchObject({ state: 'partial', filledQty: '2', qty: '3' })
    const cost = env.trades().reduce((sum, fill) => sum + Number(fill.price) * Number(fill.qty), 0)
    expect(Number(env.parent().avgPrice)).toBeCloseTo(cost / 2)
    expect(env.gateway.cancel(env.parent().id, 'ui')).toMatchObject({ ok: true })
    for (let i = 0; i < 6; i += 1) env.print(PERP, 95)
    expect(env.parent()).toMatchObject({ state: 'canceled', filledQty: '2' })
    expect(env.qty()).toBe(2)
  })

  it.each([
    ['冰山', ICEBERG],
    ['追单', CHASE],
    ['回撤单', PULLBACK],
  ] as const)('永续%s：全部成交后结束，总量不多不少', async (_, slice) => {
    const env = await start(slice)
    for (let i = 0; i < 20 && env.parent().state !== 'filled'; i += 1) env.print(PERP, i % 2 ? 97 - i : 100 - i)
    expect(env.parent()).toMatchObject({ state: 'filled', filledQty: '3' })
    expect(env.qty()).toBe(3)
    for (let i = 0; i < 3; i += 1) env.print(PERP, 70)
    expect(env.qty()).toBe(3)
  })

  it('永续用追单平仓：只减仓，平完为零，不反手', async () => {
    const env = await setup(undefined, '1')
    const id = env.open('crypto')
    env.print(PERP, 100)
    env.gateway.place(buy(id, PERP, '3'), 'ui')
    env.print(PERP, 100)
    const sell = { ...buy(id, PERP, '3', '100'), side: 'sell' as const, slice: CLOSE }
    expect(env.gateway.place(sell, 'ui')).toMatchObject({ ok: false })
    expect(env.gateway.place({ ...sell, reduceOnly: true }, 'ui')).toMatchObject({ ok: true })
    for (let i = 0; i < 8; i += 1) env.print(PERP, 101 + i)
    expect(Number(env.ledger.derive().positions(id)[0]?.qty ?? '0')).toBe(0)
    expect(env.orders().filter((order) => ['working', 'partial'].includes(order.state))).toEqual([])
  })

  it('A 股：五种都拒绝，不留委托', async () => {
    const env = await setup(undefined, '1')
    const id = env.open('ashare')
    env.print(STOCK, 10)
    for (const slice of [TWAP, ICEBERG, CHASE, PULLBACK, CLOSE])
      expect(env.gateway.place({ ...buy(id, STOCK, '300', '10'), slice }, 'ui')).toMatchObject({ ok: false })
    expect(env.orders()).toEqual([])
  })
})
