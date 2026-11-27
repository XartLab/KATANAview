// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type Account,
  type InstrumentInput,
  type Order,
  type Trade,
  createLedger,
  createMemoryPort,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { messageText } from '@katanaview/ledger'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { PaperFeed, PaperRules, RawPrint } from './types.ts'

// 模拟盘（#1108）在网关里的行为：账户建在 paper 来源下，下单经同一条网关、锁与风控，撮合复用回放场所，成交写台账。
// A 股规则的情形（涨停价 11、跌停价 9、T+1、时段）由测试自己交（真实的由服务按行情与规则表算，见 service/src/trading/paper.ts）。

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 12, 2)
const STOCK = 'A1.XSHG'
const COIN = 'C1USDT.X'
const SPECS: Record<string, InstrumentInput> = {
  [STOCK]: { ref: STOCK, kind: 'stock', base: 'A1', quote: 'CNY', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  [COIN]: { ref: COIN, kind: 'spot', base: 'C1', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  'US1.XNAS': {
    ref: 'US1.XNAS',
    kind: 'stock',
    base: 'US1',
    quote: 'USD',
    tickSize: '0.01',
    contractSize: '1',
    qtyStep: '0',
  },
}

async function setup() {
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
  const rules: PaperRules = {
    market: (instrument) =>
      instrument === STOCK || instrument === 'US1.XNAS' ? 'ashare' : instrument === COIN ? 'crypto' : null,
    ashare: ({ held, buys, reserved, now: at }) => {
      const today = buys
        .filter((buy) => Math.floor(buy.time / DAY) === Math.floor(at / DAY))
        .reduce((sum, buy) => sum + buy.qty, 0)
      return {
        ok: true,
        context: {
          lot: { min: 100, step: 100 },
          tickSize: '0.01',
          phase,
          settlement: 'T+1',
          limits: { up: '11', down: '9' },
          held: String(held),
          sellable: String(Math.max(0, held - today - reserved)),
        },
      }
    },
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
const sell = (account: string, instrument: string, qty: string, price?: string) => ({
  ...buy(account, instrument, qty, price),
  side: 'sell' as const,
})

describe('模拟盘账户', () => {
  it('账户来源是 paper，带市场与费率默认值，初始资金记一笔入金', async () => {
    const env = await setup()
    const id = env.open('crypto')
    expect(env.account(id)).toMatchObject({
      source: 'paper',
      currency: 'USDT',
      paper: { market: 'crypto', commissionRate: '0.001', commissionMin: '0', stampRate: '0', resets: 0 },
    })
    expect(env.gateway.venues().some((item) => item.source === 'paper')).toBe(true)
    expect(env.ledger.derive().summary(id)?.balance).toBe('100000')
  })

  it('模拟盘没有 A 股市场：开 A 股账户被拒，原因与规则名写明（#2396）', async () => {
    const env = await setup()
    const opened = env.gateway.openPaperAccount({ name: '模拟', market: 'ashare', initialCash: '100000' })
    expect(opened).toMatchObject({ ok: false, code: 'venue', rule: 'ashare.manual' })
    expect(env.ledger.query({ kind: 'accounts' })).toHaveLength(0)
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
    // 测试里的 US1.XNAS 由规则表归到 ashare：加密账户碰不了（A 股场所本身的拒绝另见「A 股不收手动单」）
    expect(env.gateway.place(buy(id, 'US1.XNAS', '100'), 'ui')).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('A 股不收手动单（#2396）', () => {
  // 网关入口一处按品种的场所拒绝，跟账户是哪一种无关：已有的 A 股模拟账户（升级前开的）也一样只读。
  // 这里用一个能通过别的检查的加密模拟账户去碰 A 股品种，所以红的只可能是这道门。
  it('下单、预检、改单、设止盈止损、平仓反手、Agent 的待确认单都被拒，写明规则名', async () => {
    const env = await setup()
    const id = env.open('crypto')
    const blocked = { ok: false, code: 'venue', rule: 'ashare.manual' }
    expect(env.gateway.place(buy(id, STOCK, '100'), 'ui')).toMatchObject(blocked)
    expect(env.gateway.place(buy(id, STOCK, '100', '10'), 'accepted')).toMatchObject(blocked)
    expect(env.gateway.check(buy(id, STOCK, '100', '10'))).toMatchObject(blocked)
    expect(env.gateway.setProtection(id, STOCK, { takeProfit: '12' }, 'ui')).toMatchObject(blocked)
    expect(env.gateway.close(id, STOCK, 'ui')).toMatchObject(blocked)
    expect(env.gateway.reverse(id, STOCK, 'ui')).toMatchObject(blocked)
    expect(env.gateway.submitPending(buy(id, STOCK, '100', '10'), '想买', 'agent:test')).toMatchObject(blocked)
    expect(env.gateway.venues().length).toBeGreaterThan(0)
    expect(env.trades()).toHaveLength(0)
    expect(env.orders()).toHaveLength(0)
  })

  it('原因里写「A 股暂不支持手动交易」，界面显示的就是它', async () => {
    const env = await setup()
    const id = env.open('crypto')
    const result = env.gateway.place(buy(id, STOCK, '100'), 'ui')
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : messageText(result.message)).toContain('A 股暂不支持手动交易')
  })

  it('三个交易所都拒，别的场所（加密、美股）不受影响', async () => {
    const env = await setup()
    const id = env.open('crypto', '1000')
    env.print(COIN, 100)
    for (const instrument of ['600519.XSHG', '000001.XSHE', '920000.BJSE'])
      expect(env.gateway.place(buy(id, instrument, '100', '10'), 'ui')).toMatchObject({ rule: 'ashare.manual' })
    expect(env.gateway.place(buy(id, COIN, '1', '100'), 'ui')).toMatchObject({ ok: true })
  })
})

describe('升级前开的 A 股模拟账户只读（#2396）', () => {
  // 账户由旧版本的台账带来：先用一份台账写进 A 股模拟账户与一张挂单，再让网关接着这份存档启动
  async function legacy() {
    let counter = 0
    const now = () => T0
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now, newId: () => `l${++counter}` })
    await ledger.ready
    const write = ledger.claimAdapter('paper')
    const created = write({
      type: 'account.create',
      name: '旧 A 股模拟',
      currency: 'CNY',
      source: 'paper',
      positionMode: 'netting',
      paper: {
        market: 'ashare',
        initialCash: '100000',
        commissionRate: '0.00025',
        commissionMin: '5',
        stampRate: '0.0005',
        transferRate: '0.00001',
        resets: 0,
        lastResetAt: null,
      },
    })
    if (!created.ok || !created.id) throw new Error(why(created))
    const spec = write({ type: 'instrument.upsert', spec: SPECS[STOCK] })
    if (!spec.ok) throw new Error(why(spec))
    const added = write({
      type: 'order.add',
      account: created.id,
      orders: [
        {
          instrument: STOCK,
          side: 'buy',
          type: 'limit',
          tif: 'GTC',
          qty: '100',
          price: '10',
          stopPrice: null,
          state: 'working',
          createdAt: T0,
        },
      ],
    })
    if (!added.ok) throw new Error(why(added))
    const gateway = createGateway({
      ledger,
      storage: { getItem: () => null, setItem: () => {} },
      replay: createFakeReplayPort().port,
      paper: {
        feed: { now, tape: () => () => {} },
        rules: { market: () => 'ashare', ashare: () => ({ ok: false, message: '' }) as never, sealed: () => null },
      },
      specFor: (ref) => SPECS[ref] ?? null,
      newId: () => `g${++counter}`,
      wallNow: now,
      riskPollMs: 0,
    })
    return { ledger, gateway, id: created.id }
  }

  it('不能重置：网关用 ashare.manual 拒，账户里的数据还在', async () => {
    const env = await legacy()
    const result = env.gateway.resetPaperAccount(env.id)
    expect(result).toMatchObject({ ok: false, code: 'venue', rule: 'ashare.manual' })
    expect(result.ok ? '' : messageText(result.message)).toContain('只读')
    expect((env.ledger.query({ kind: 'accounts' }) as Account[]).find((a) => a.id === env.id)?.paper?.resets).toBe(0)
  })

  it('启动时挂着的单撤掉并写明原因，不再撮合', async () => {
    const env = await legacy()
    const orders = env.ledger.queryAll({ kind: 'orders' }) as Order[]
    expect(orders).toHaveLength(1)
    expect(orders[0]).toMatchObject({ state: 'canceled' })
    expect(orders[0].comment).toContain('A 股暂不支持手动交易')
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
    expect(env.trades()[1]).toMatchObject({ side: 'sell', price: '111' })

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
    expect(env.trades()[3]).toMatchObject({ side: 'sell', price: '131' })
    expect(env.orders().filter((order) => order.state === 'working')).toHaveLength(0)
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
