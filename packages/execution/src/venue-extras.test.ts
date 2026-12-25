// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort, type Account, type InstrumentInput, type Order } from '@katanaview/ledger'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { Venue, VenueOrderIn } from './types.ts'
import type { ExchangeIdentity, VenueSnapshot } from './venue-reports.ts'

// 交易所类场所的网关侧契约（#407）：有效期（tif）、场所自己的数量规则、只减仓、双向持仓的腿、括号单随入场单一起发。
// 场所用测试自己的桩（记下 submit 收到的每张单），不经 OKX 与网络。

const PERP = 'BTCUSDT-PERP.OKX'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0' },
}
const T = Date.UTC(2026, 10, 7, 12, 0, 0)
const IDENTITY: ExchangeIdentity = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX 1', currency: 'USDT' }
const snapshot = (patch: Partial<VenueSnapshot> = {}): VenueSnapshot => ({
  orders: [],
  fills: [],
  positions: [],
  balances: null,
  hedge: false,
  at: T,
  ...patch,
})

async function setup(stub: Partial<Venue> = {}, hedge = false, initial: Partial<VenueSnapshot> = {}) {
  const sent: VenueOrderIn[] = []
  let counter = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T + 3_600_000,
    newId: () => `l${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  // 网关占住的回报写入口，留一份给测试替它写分腿成交
  const writers = new Map<string, ReturnType<typeof ledger.claimAdapter>>()
  const claim = ledger.claimAdapter
  ledger.claimAdapter = (name) => {
    const writer = claim(name)
    writers.set(name, writer)
    return writer
  }
  const venue: Venue = {
    id: 'stub',
    source: 'sim',
    check: () => ({ ok: true }),
    now: () => T,
    configure: () => {},
    submit: (order) => {
      sent.push(order)
      return { ok: true, pending: true }
    },
    amend: () => ({ ok: true }),
    cancel: () => ({ ok: true }),
    restore: () => ({ ok: true }),
    knows: () => false,
    lastTime: () => T,
    watch: () => {},
    lastPrice: () => '60000',
    dispose: () => {},
    onUpdate: () => () => {},
    ...stub,
  } as Venue
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    specFor: (ref) => SPECS[ref] ?? null,
    wallNow: () => T + 1000,
    riskPollMs: 0,
    venues: [() => venue],
  })
  gateway.reports.snapshot(IDENTITY, snapshot({ hedge, ...initial }))
  const [account] = ledger.queryAll({ kind: 'accounts' }) as Account[]
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  return { gateway, ledger, sent, account: account!.id, orders, writers }
}

const limit = (account: string, extra: Record<string, unknown> = {}) =>
  ({ account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '60000', ...extra }) as const

describe('BIT 美股只读账户', () => {
  const identity: ExchangeIdentity = { provider: 'bit', ref: 'bit:readonly', env: 'live', name: 'BIT', currency: 'USD' }
  const bit = {
    at: T,
    cash: '5.01',
    available: null,
    positions: [{ symbol: 'AAPL.BIT', qty: '1.25', avgPrice: '90' }],
    orders: [
      {
        id: '001',
        symbol: 'AAPL.BIT',
        state: 'partial',
        type: 'limit',
        side: 'buy',
        qty: '2',
        filledQty: '1.25',
        price: '100',
        avgPrice: null,
      },
    ],
  } satisfies NonNullable<VenueSnapshot['bit']>

  it('按连接归属保存快照，不推断成交，断开和重启都保留最后一次数据', async () => {
    const { ledger, gateway, orders } = await setup()
    const account = () =>
      (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((a) => a.external?.provider === 'bit')
    gateway.reports.link(identity, 'connected', false)
    expect(account()).toBeUndefined()
    expect(gateway.reports.snapshot(identity, snapshot({ bit }))).toMatchObject({ ok: true, orders: 0, fills: 0 })
    expect(account()).toMatchObject({
      source: 'live',
      currency: 'USD',
      external: { provider: 'bit', ref: 'bit:readonly' },
      venue: { link: 'connected', bit },
    })
    expect(account()?.venue?.balances).toBeUndefined()
    const other = ledger.claimAdapter('other')
    expect(other({ type: 'account.update', account: account()!.id, patch: { venue: account()!.venue! } }).ok).toBe(
      false,
    )
    expect(orders()).toEqual([])
    expect(ledger.queryAll({ kind: 'trades' })).toEqual([])
    gateway.reports.link(identity, 'disconnected', false)
    expect(account()?.venue).toMatchObject({ link: 'disconnected', bit })
    gateway.reports.snapshot(identity, snapshot({ bit }))
    gateway.reports.startup()
    expect(account()?.venue).toMatchObject({ link: 'disconnected', bit })
  })

  it('不把 BIT 路由到另一个实盘场所，不收交易增量、残缺快照和倒序快照', async () => {
    const { ledger, gateway, sent } = await setup({ source: 'live' })
    const account = () =>
      (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((a) => a.external?.provider === 'bit')
    expect(gateway.reports.snapshot(identity, snapshot()).ok).toBe(false)
    expect(gateway.reports.snapshot(identity, snapshot({ bit: { ...bit, cash: 'NaN' } })).ok).toBe(false)
    expect(account()).toBeUndefined()
    expect(gateway.reports.snapshot(identity, snapshot({ bit })).ok).toBe(true)
    expect(gateway.reports.snapshot(identity, snapshot({ at: T - 1, bit: { ...bit, cash: '0', at: T - 1 } })).ok).toBe(
      false,
    )
    expect(account()?.venue?.bit?.cash).toBe('5.01')
    expect(gateway.reports.update(identity, { orders: [], fills: [], hedge: false }).ok).toBe(false)
    expect(gateway.quote(account()!.id, PERP)).toBeNull()
    expect(gateway.place(limit(account()!.id), 'ui')).toMatchObject({ ok: false })
    expect(sent).toEqual([])
  })
})

describe('有效期 tif', () => {
  it('场所不支持的有效期在写台账之前被拒，原因里说清支持哪些', async () => {
    const { gateway, account, sent, orders } = await setup()
    const result = gateway.place(limit(account, { tif: 'IOC' }), 'ui')
    expect(result).toMatchObject({ ok: false, code: 'invalid' })
    expect(sent).toHaveLength(0)
    expect(orders()).toHaveLength(0)
  })
  it('场所声明支持的有效期原样交给场所；不给就是 GTC；post_only 不能配市价', async () => {
    const { gateway, account, sent } = await setup({ tifs: ['GTC', 'IOC', 'post_only'] })
    expect(gateway.place(limit(account, { tif: 'IOC' }), 'ui')).toMatchObject({ ok: true })
    expect(gateway.place(limit(account), 'ui')).toMatchObject({ ok: true })
    expect(sent.map((order) => order.tif)).toEqual(['IOC', 'GTC'])
    expect(
      gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1', tif: 'post_only' }, 'ui'),
    ).toMatchObject({ ok: false, code: 'invalid' })
    expect(gateway.place(limit(account, { tif: 'bogus' }), 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    // 止损限价是条件单，场所没有有效期入参，非 GTC 要拒
    expect(
      gateway.place(
        {
          account,
          instrument: PERP,
          side: 'buy',
          type: 'stop_limit',
          qty: '1',
          price: '59000',
          stopPrice: '59500',
          tif: 'post_only',
        },
        'ui',
      ),
    ).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('场所能力 venues()（#1046，面板按它出有效期选项）', () => {
  it('场所声明的有效期原样报出；没声明只报 GTC', async () => {
    const declared = await setup({ tifs: ['GTC', 'IOC', 'FOK', 'post_only'] })
    expect(declared.gateway.venues().find((item) => item.id === 'stub')?.tifs).toEqual([
      'GTC',
      'IOC',
      'FOK',
      'post_only',
    ])
    const plain = await setup({ tifs: undefined })
    expect(plain.gateway.venues().find((item) => item.id === 'stub')?.tifs).toEqual(['GTC'])
  })
})

describe('场所自己的规则 validate', () => {
  it('不合法就拒，台账里没有这张单，场所没有收到', async () => {
    const { gateway, account, sent, orders } = await setup({
      validate: () => ({ ok: false, code: 'invalid', message: { id: 'test.lot', message: '张数要是 1 的整数倍' } }),
    })
    expect(gateway.place(limit(account), 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(sent).toHaveLength(0)
    expect(orders()).toHaveLength(0)
  })
})

describe('括号单随入场单一起发（nativeBracket）', () => {
  it('场所声明 nativeBracket：入场单带 bracket、出场两张单不单独 submit，台账里是入场加两张出场', async () => {
    const { gateway, account, sent, orders } = await setup({ nativeBracket: true })
    const result = gateway.place(limit(account, { takeProfit: '65000', stopLoss: '58000' }), 'ui')
    expect(result).toMatchObject({ ok: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.bracket).toMatchObject({ takeProfit: { price: '65000' }, stopLoss: { stopPrice: '58000' } })
    expect(orders()).toHaveLength(3)
  })
  it('没声明时出场单由网关另外 submit（不带 bracket）', async () => {
    const { gateway, account, sent } = await setup()
    gateway.place(limit(account, { takeProfit: '65000', stopLoss: '58000' }), 'ui')
    expect(sent[0]!.bracket).toBeUndefined()
  })
})

describe('只减仓与双向持仓的腿', () => {
  it('净持仓：平仓单带 reduceOnly，开仓单不带', async () => {
    const env = await setup({ tifs: ['GTC'] }, false, {
      positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
    })
    expect(env.gateway.close(env.account, PERP, 'ui')).toMatchObject({ ok: true })
    expect(env.sent.at(-1)).toMatchObject({ side: 'sell', reduceOnly: true })
    expect(env.gateway.place(limit(env.account), 'ui')).toMatchObject({ ok: true })
    expect(env.sent.at(-1)!.reduceOnly).toBeUndefined()
  })
  it('手动挂的保护单带 reduceOnly，多仓空仓都是（k-atana#3851）', async () => {
    for (const [qty, side, prices] of [
      ['1', 'sell', { takeProfit: '70000', stopLoss: '50000' }],
      ['-1', 'buy', { takeProfit: '50000', stopLoss: '70000' }],
    ] as const) {
      const env = await setup({}, false, { positions: [{ instrument: PERP, qty, avgPrice: '60000' }] })
      expect(env.gateway.setProtection(env.account, PERP, prices, 'ui')).toMatchObject({ ok: true })
      expect(env.sent).toHaveLength(2)
      for (const order of env.sent) expect(order).toMatchObject({ side, reduceOnly: true })
    }
  })

  it('双向持仓设持仓止盈止损：说清读不到分腿持仓，不说没有仓位，也不发单', async () => {
    const env = await setup({}, true)
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '50000' }, 'ui')).toMatchObject({
      ok: false,
      message: { id: 'execution.protection.noLegs' },
    })
    expect(env.sent).toEqual([])
  })

  it('双向持仓：开多是 buy + long，开空是 sell + short；净持仓账户不带腿', async () => {
    const hedge = await setup({}, true)
    hedge.gateway.place(limit(hedge.account), 'ui')
    hedge.gateway.place(limit(hedge.account, { side: 'sell' }), 'ui')
    expect(hedge.sent.map((order) => order.posSide)).toEqual(['long', 'short'])
    const net = await setup()
    net.gateway.place(limit(net.account), 'ui')
    expect(net.sent[0]!.posSide ?? null).toBeNull()
  })
})

describe('交易所已有持仓单独挂保护单', () => {
  it('净持仓：两张各自只减仓、不配二选一组（交易所委托号留给场所回报写）', async () => {
    const env = await setup({}, false, { positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }] })
    expect(
      env.gateway.setProtection(env.account, PERP, { takeProfit: '70000', stopLoss: '50000' }, 'ui'),
    ).toMatchObject({ ok: true })
    expect(env.sent.map((order) => [order.link, order.reduceOnly, order.side])).toEqual([
      [null, true, 'sell'],
      [null, true, 'sell'],
    ])
    expect(env.orders().map((order) => order.exchangeOrderId)).toEqual([null, null])
  })

  async function hedged() {
    let emit: Parameters<Venue['onUpdate']>[0] = () => {}
    const canceled: string[] = []
    const env = await setup(
      {
        onUpdate: (listener) => {
          emit = listener
          return () => {}
        },
        cancel: (id) => {
          canceled.push(id)
          return { ok: true, pending: true }
        },
      },
      true,
    )
    // 回报写入口眼下不写双向持仓的分腿成交，这里直接替它写
    const adapter = env.writers.get('okx')!
    expect(adapter({ type: 'instrument.upsert', spec: SPECS[PERP]! }).ok).toBe(true)
    let n = 0
    const trade = (side: 'buy' | 'sell', positionSide: 'long' | 'short', qty: string) => {
      const made = adapter({
        type: 'trade.add',
        account: env.account,
        trades: [{ instrument: PERP, side, positionSide, qty, price: '60000', time: T - 100 + ++n, execId: `h${n}` }],
      })
      expect(made.ok ? '' : JSON.stringify(made.message)).toBe('')
    }
    const fill = () =>
      emit({ orders: [], fills: [{ accountId: env.account, instrument: PERP, orderId: 'x', index: 0 } as never] })
    return { ...env, canceled, trade, fill }
  }

  it('双向持仓：按腿挂，只发平仓组合（sell + long、buy + short）', async () => {
    const env = await hedged()
    env.trade('buy', 'long', '2')
    env.trade('sell', 'short', '1')
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '50000' }, 'ui')).toMatchObject({ ok: false })
    expect(env.sent).toEqual([])
    env.gateway.setProtection(env.account, PERP, { stopLoss: '50000', leg: 'long' }, 'ui')
    env.gateway.setProtection(env.account, PERP, { stopLoss: '70000', leg: 'short' }, 'ui')
    expect(env.sent.map((order) => [order.side, order.posSide, order.qty])).toEqual([
      ['sell', 'long', '2'],
      ['buy', 'short', '1'],
    ])
  })

  it('双向持仓：没有仓位的腿不发单；一条腿平了只撤它的保护单', async () => {
    const env = await hedged()
    env.trade('buy', 'long', '1')
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '70000', leg: 'short' }, 'ui')).toMatchObject({
      ok: false,
    })
    expect(env.sent).toEqual([])
    env.trade('sell', 'short', '1')
    env.gateway.setProtection(env.account, PERP, { stopLoss: '50000', leg: 'long' }, 'ui')
    env.gateway.setProtection(env.account, PERP, { stopLoss: '70000', leg: 'short' }, 'ui')
    const [longStop] = env.sent
    env.trade('sell', 'long', '1')
    env.fill()
    expect(env.canceled).toEqual([longStop!.id])
  })
})
