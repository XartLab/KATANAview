// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  BRACKET_TAG,
  createLedger,
  createMemoryPort,
  legComment,
  type Account,
  type Cashflow,
  type InstrumentInput,
  type Order,
  type ReconcileRun,
  type Trade,
} from '@katanaview/ledger'
import { clientOrderIdOf } from './client-order-id.ts'
import { createGateway } from './gateway.ts'
import type { FillAudit } from './fill-audit.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { VenueUpdate } from './types.ts'
import {
  planReconcile,
  type ExchangeIdentity,
  type ReportedFill,
  type ReportedOrder,
  type VenueSnapshot,
} from './venue-reports.ts'

// 场所回报写入（#1459）：对账补齐成交的生成（无差、多出、少了、反向）、同一个 uid 删了再加回是同一个账户、
// 断开只标状态、重连不重复、交易所账户不接受手工补录。

const PERP = 'BTCUSDT-PERP.OKX'
const ETH = 'ETHUSDT-PERP.OKX'
const BCH = 'BCHUSDT-PERP.OKX'
const SPECS: Record<string, InstrumentInput> = {
  [BCH]: { ref: BCH, kind: 'linear', base: 'BCH', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0.01' },
  [PERP]: { ref: PERP, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0' },
  [ETH]: { ref: ETH, kind: 'linear', base: 'ETH', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
}
const SPOT = 'BTCUSDT.OKX'
SPECS[BCH] = {
  ref: BCH,
  kind: 'linear',
  base: 'BCH',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.01',
}
SPECS[SPOT] = { ref: SPOT, kind: 'spot', base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0' }
const T = Date.UTC(2026, 10, 7, 12, 0, 0)
const IDENTITY: ExchangeIdentity = {
  provider: 'okx',
  ref: 'okx:7700123456:demo',
  env: 'demo',
  name: 'OKX 7700123456',
  currency: 'USDT',
}

async function setup() {
  let counter = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T + 3_600_000,
    newId: () => `l${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  let emit!: (update: VenueUpdate) => void
  const gateway = createGateway({
    decorateVenue: (venue) => ({
      ...venue,
      onUpdate(listener) {
        emit = listener
        return venue.onUpdate(listener)
      },
    }),
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    specFor: (ref) => SPECS[ref] ?? null,
    wallNow: () => T + 1000,
    riskPollMs: 0,
  })
  const accounts = () => ledger.queryAll({ kind: 'accounts' }) as Account[]
  const trades = () => ledger.queryAll({ kind: 'trades' }) as Trade[]
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  return { ledger, gateway, accounts, trades, orders, emit }
}

const order = (patch: Partial<ReportedOrder> = {}): ReportedOrder => ({
  exchangeOrderId: 'O-1',
  clientId: null,
  instrument: PERP,
  side: 'buy',
  type: 'limit',
  tif: null,
  state: 'working',
  qty: '1',
  price: '59000',
  filledQty: '0',
  avgPrice: null,
  createdAt: T,
  updatedAt: T,
  external: true,
  ...patch,
})
const fill = (patch: Partial<ReportedFill> = {}): ReportedFill => ({
  execId: 'F-1',
  exchangeOrderId: null,
  instrument: PERP,
  side: 'buy',
  qty: '1',
  price: '60000',
  time: T - 5000,
  fee: { amount: '-0.1', currency: 'USDT' },
  liquidity: 'taker',
  ...patch,
})
const snapshot = (patch: Partial<VenueSnapshot> = {}): VenueSnapshot => ({
  orders: [],
  fills: [],
  positions: [],
  balances: null,
  hedge: false,
  at: T,
  ...patch,
})

describe('OKX 原生算法父单', () => {
  const methods: NonNullable<Order['slice']>['method'][] = [
    { kind: 'twap', szLimit: '1', pxLimit: '60000', timeInterval: '5', pxSpread: '1' },
    { kind: 'smart_iceberg', szLimit: '1', lmtOrderNumber: '2', aggressiveness: 'mid' },
    { kind: 'chase' },
  ]

  async function openParent(method: NonNullable<Order['slice']>['method']) {
    const rig = await setup()
    rig.gateway.reports.snapshot(IDENTITY, snapshot())
    const write = rig.ledger.claimAdapter('test')
    expect(write({ type: 'instrument.upsert', spec: SPECS[PERP]! }).ok).toBe(true)
    expect(
      write({
        type: 'order.add',
        account: rig.accounts()[0]!.id,
        orders: [
          {
            instrument: PERP,
            side: 'buy',
            type: 'limit',
            price: '60000',
            qty: '2',
            state: 'working',
            createdAt: T,
            slice: { method },
            reduceOnly: true,
          },
        ],
      }).ok,
    ).toBe(true)
    const parent = rig.orders()[0]!
    return { ...rig, parent, clientId: clientOrderIdOf(parent.id) }
  }

  it.each(['回执', '算法推送', '对账'])('%s 确认算法号时立即认领先到的子单与成交', async (route) => {
    const { gateway, orders, trades, parent, clientId, emit, ledger } = await openParent(methods[1]!)
    const first = order({
      clientId: 'O123',
      algoId: '42',
      algoClOrdId: '',
      external: false,
      state: 'filled',
      filledQty: '1',
      avgPrice: '60000',
    })
    const maker = fill({ exchangeOrderId: 'O-1', time: T, liquidity: 'maker' })
    gateway.reports.update(IDENTITY, { ...snapshot(), orders: [first], fills: [maker] })
    expect(orders()).toHaveLength(2)
    const tradeId = trades()[0]!.id
    if (route === '回执') {
      emit({
        orders: [
          {
            orderId: parent.id,
            exchangeOrderId: '42',
            state: 'working',
            filledQty: '0',
            avgPrice: null,
            endedAt: null,
          },
        ],
        fills: [],
      })
    } else if (route === '算法推送') {
      gateway.reports.update(IDENTITY, { ...snapshot(), algos: [{ clientId, algoId: '42', state: 'active', at: T }] })
    } else {
      gateway.reports.snapshot(
        IDENTITY,
        snapshot({
          orders: [{ ...first, algoClOrdId: clientId }],
          positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
        }),
      )
    }
    expect(orders().find((item) => item.id === parent.id)?.filledQty).toBe('1')
    const kids = () => orders().filter((item) => item.parentId === parent.id)
    expect(kids()).toMatchObject([{ exchangeOrderId: 'O-1', state: 'filled' }])
    expect(trades()).toMatchObject([{ id: tradeId, orderId: kids()[0]!.id }])
    const next = { ...first, exchangeOrderId: 'O-2', clientId: 'O456' }
    gateway.reports.update(IDENTITY, {
      ...snapshot(),
      orders: [first, next],
      fills: [maker, { ...maker, exchangeOrderId: 'O-2', execId: 'F-2' }],
    })
    expect(orders().find((item) => item.id === parent.id)).toMatchObject({ filledQty: '2', state: 'filled' })
    expect(new Set(trades().map((trade) => trade.orderId))).toEqual(new Set(kids().map((item) => item.id)))
    expect(ledger.derive().positions(parent.accountId)).toMatchObject([{ qty: '2' }])
  })

  it('BCH 已成交的数量不受申报步长限制，重放后持仓等于净成交', async () => {
    const { gateway, ledger, accounts, trades, orders } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    const buy = fill({ instrument: BCH, exchangeOrderId: 'O-1', qty: '0.054', time: T })
    const report = {
      ...snapshot(),
      orders: [order({ instrument: BCH, state: 'filled', qty: '0.054', filledQty: '0.054', avgPrice: '60000' })],
      fills: [buy],
    }
    gateway.reports.update(IDENTITY, report)
    expect(orders()).toMatchObject([{ state: 'filled' }])
    expect(trades().map((trade) => trade.qty)).toEqual(['0.054'])
    gateway.reports.update(IDENTITY, {
      ...report,
      fills: [buy, fill({ instrument: BCH, execId: 'F-2', side: 'sell', qty: '0.015', time: T + 1 })],
    })
    expect(ledger.derive().positions(accounts()[0]!.id)).toMatchObject([{ instrument: BCH, qty: '0.039' }])
  })

  it.each(methods)('$kind 子单各记各的委托和成交，父单按子单累计，足量才结束', async (method) => {
    const { gateway, orders, trades, parent, clientId } = await openParent(method)
    const root = () => orders().find((item) => item.id === parent.id)!
    const kids = () => orders().filter((item) => item.parentId === parent.id)
    const first = order({
      clientId: 'child',
      algoClOrdId: clientId,
      algoId: '42',
      state: 'filled',
      filledQty: '1',
      avgPrice: '59000',
    })
    const maker = fill({ exchangeOrderId: 'O-1', price: '59000', liquidity: 'maker', time: T })
    gateway.reports.update(IDENTITY, { ...snapshot(), orders: [first, first, order()], fills: [maker, maker] })
    expect(root()).toMatchObject({
      exchangeOrderId: '42',
      qty: '2',
      price: '60000',
      state: 'partial',
      filledQty: '1',
      avgPrice: '59000',
    })
    expect(kids()).toMatchObject([{ exchangeOrderId: 'O-1', state: 'filled', filledQty: '1', reduceOnly: true }])
    const next = order({ exchangeOrderId: 'O-2', algoId: '42', state: 'filled', filledQty: '1', avgPrice: '60000' })
    gateway.reports.update(IDENTITY, { ...snapshot(), orders: [first, next] })
    const taker = fill({ execId: 'F-2', exchangeOrderId: 'O-2', time: T + 1 })
    gateway.reports.update(IDENTITY, { ...snapshot(), fills: [maker, taker, taker] })
    expect(root()).toMatchObject({ state: 'filled', filledQty: '2', avgPrice: '59500' })
    expect(kids()).toHaveLength(2)
    expect(new Set(trades().map((trade) => trade.orderId))).toEqual(new Set(kids().map((item) => item.id)))
  })

  it('REST 成交先到，子单后到时补关联到子单，不重复入账', async () => {
    const { gateway, orders, trades, clientId, parent } = await openParent(methods[0]!)
    const first = fill({ exchangeOrderId: 'O-1', time: T, liquidity: 'maker' })
    gateway.reports.update(IDENTITY, { ...snapshot(), fills: [first] })
    expect(trades()).toMatchObject([{ orderId: null }])
    gateway.reports.update(IDENTITY, {
      ...snapshot(),
      orders: [order({ algoId: '42', algoClOrdId: clientId, state: 'filled', filledQty: '1', avgPrice: '60000' })],
    })
    const kid = orders().find((item) => item.parentId === parent.id)!
    expect(trades()).toMatchObject([{ orderId: kid.id }])
    gateway.reports.update(IDENTITY, { ...snapshot(), fills: [first] })
    expect(trades()).toHaveLength(1)
  })

  it.each(['canceled', 'rejected'] as const)('%s 先到，迟到的成交补齐明细，不重开父单', async (state) => {
    const { gateway, orders, clientId, trades, parent } = await openParent(methods[0]!)
    gateway.reports.update(IDENTITY, { ...snapshot(), algos: [{ clientId, algoId: '42', state: 'active', at: T }] })
    gateway.reports.update(IDENTITY, { ...snapshot(), algos: [{ clientId: '', algoId: '42', state, at: T + 1 }] })
    gateway.reports.update(IDENTITY, {
      ...snapshot(),
      orders: [order({ algoId: '42', state: 'filled', filledQty: '1', avgPrice: '60000' })],
      fills: [fill({ exchangeOrderId: 'O-1', time: T, liquidity: null })],
    })
    expect(orders().find((item) => item.id === parent.id)).toMatchObject({ state, endedAt: T + 1, filledQty: '1' })
    const kid = orders().find((item) => item.parentId === parent.id)!
    expect(trades()).toMatchObject([{ orderId: kid.id }])
  })
})

describe('planReconcile：对账补齐成交的生成', () => {
  it('BCH 已成交的数量不受申报步长限制，重放后持仓等于净成交', async () => {
    const { gateway, ledger, accounts, trades, orders } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    const buy = fill({ instrument: BCH, exchangeOrderId: 'O-1', qty: '0.054', time: T })
    const report = {
      ...snapshot(),
      orders: [order({ instrument: BCH, state: 'filled', qty: '0.054', filledQty: '0.054', avgPrice: '60000' })],
      fills: [buy],
    }
    gateway.reports.update(IDENTITY, report)
    expect(orders()).toMatchObject([{ state: 'filled' }])
    expect(trades().map((trade) => trade.qty)).toEqual(['0.054'])
    gateway.reports.update(IDENTITY, {
      ...report,
      fills: [buy, fill({ instrument: BCH, execId: 'F-2', side: 'sell', qty: '0.015', time: T + 1 })],
    })
    expect(ledger.derive().positions(accounts()[0]!.id)).toMatchObject([{ instrument: BCH, qty: '0.039' }])
  })

  it('无差：不补', () => {
    expect(planReconcile({ qty: '1', avgPrice: '60000' }, { qty: '1', avgPrice: '60500' })).toBeNull()
    expect(planReconcile({ qty: '0', avgPrice: null }, null)).toBeNull()
  })
  it('交易所多出：补一笔同方向的，价格取交易所的均价', () => {
    expect(planReconcile({ qty: '0', avgPrice: null }, { qty: '2', avgPrice: '60000' })).toEqual({
      side: 'buy',
      qty: '2',
      price: '60000',
    })
    expect(planReconcile({ qty: '1', avgPrice: '59000' }, { qty: '3', avgPrice: '60000' })).toEqual({
      side: 'buy',
      qty: '2',
      price: '60000',
    })
    expect(planReconcile({ qty: '0', avgPrice: null }, { qty: '-2', avgPrice: '3000' })).toEqual({
      side: 'sell',
      qty: '2',
      price: '3000',
    })
  })
  it('交易所少了：补一笔反方向的；交易所已空仓不给价，取台账自己的均价（平仓不产生盈亏）', () => {
    expect(planReconcile({ qty: '3', avgPrice: '59000' }, { qty: '1', avgPrice: '60000' })).toEqual({
      side: 'sell',
      qty: '2',
      price: '60000',
    })
    expect(planReconcile({ qty: '3', avgPrice: '59000' }, null)).toEqual({ side: 'sell', qty: '3', price: '59000' })
    expect(planReconcile({ qty: '-2', avgPrice: '3000' }, null)).toEqual({ side: 'buy', qty: '2', price: '3000' })
  })
  it('反向：多变空，一笔补到位（数量是两边的差，不是各自的数量）', () => {
    expect(planReconcile({ qty: '2', avgPrice: '59000' }, { qty: '-1', avgPrice: '60000' })).toEqual({
      side: 'sell',
      qty: '3',
      price: '60000',
    })
  })
  it('没有价格可用就不补（不编价格）', () => {
    expect(planReconcile({ qty: '0', avgPrice: null }, { qty: '1', avgPrice: null })).toBeNull()
  })
})

const BALANCES = {
  equityUsd: '40000',
  items: [
    { ccy: 'USDT', equity: '10000', available: '9000', frozen: '1000', equityUsd: '10000' },
    { ccy: 'BTC', equity: '0.5', available: '0.5', frozen: '0', equityUsd: '30000' },
  ],
}

describe('gateway.reports：交易所账户写进台账', () => {
  it('余额与权益（#1660）：快照写最新一份加时间戳；再来一份换掉旧的；这次没报留着旧的；断开不清；增量推送也换', async () => {
    const { gateway, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot({ balances: BALANCES }))
    expect(accounts()[0]!.venue?.balances).toEqual({ at: T, ...BALANCES })
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({ at: T + 1, balances: { equityUsd: '39000', items: [BALANCES.items[0]!] } }),
    )
    expect(accounts()[0]!.venue?.balances).toEqual({
      at: T + 1,
      equityUsd: '39000',
      items: [BALANCES.items[0]],
    })
    gateway.reports.snapshot(IDENTITY, snapshot({ at: T + 2 }))
    expect(accounts()[0]!.venue?.balances?.equityUsd).toBe('39000')
    gateway.reports.link(IDENTITY, 'disconnected', false)
    expect(accounts()[0]!.venue).toMatchObject({ link: 'disconnected', balances: { equityUsd: '39000' } })
    gateway.reports.link(IDENTITY, 'connected', false)
    gateway.reports.update(IDENTITY, { hedge: false, orders: [], fills: [], balances: BALANCES })
    expect(accounts()[0]!.venue?.balances).toMatchObject({ equityUsd: '40000', items: BALANCES.items })
  })

  it('首次同步：账户按 external.ref 建出来、来源是模拟，持仓用对账补齐成交补上，挂单进委托表', async () => {
    const { gateway, accounts, trades, orders, ledger } = await setup()
    const outcome = gateway.reports.snapshot(
      IDENTITY,
      snapshot({
        positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
        orders: [order()],
      }),
    )
    expect(outcome).toMatchObject({ ok: true, fills: 1, orders: 1 })
    const [account] = accounts()
    expect(account).toMatchObject({
      source: 'sim',
      currency: 'USDT',
      external: { provider: 'okx', ref: 'okx:7700123456:demo' },
      venue: { link: 'connected', baselined: true, mismatch: [] },
    })
    expect(trades()).toMatchObject([
      { kind: 'opening', side: 'buy', qty: '1', price: '60000', origin: 'adapter:okx', execId: `reconcile:${T}` },
    ])
    expect(trades()[0]!.note).toContain('对账补齐')
    expect(orders()).toMatchObject([
      { exchangeOrderId: 'O-1', state: 'working', by: 'external', instrument: PERP, accountId: account!.id },
    ])
    // 台账算出来的持仓与交易所一致
    expect(ledger.derive().positions(account!.id)).toMatchObject([{ instrument: PERP, qty: '1', avgPrice: '60000' }])
  })

  it('有真实成交时：补齐只补成交没能解释的那部分，排在这批成交之前', async () => {
    const { gateway, trades } = await setup()
    // 交易所持仓 3，最近的成交只有 1：缺 2（更早的成交超出了读取的窗口）
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({
        positions: [{ instrument: PERP, qty: '3', avgPrice: '60000' }],
        fills: [fill({ qty: '1', price: '60500', time: T - 5000 })],
      }),
    )
    const written = trades()
    expect(written).toHaveLength(2)
    const opening = written.find((item) => item.kind === 'opening')!
    expect(opening).toMatchObject({ side: 'buy', qty: '2', price: '60000' })
    expect(opening.time).toBeLessThan(T - 5000)
    expect(written.find((item) => item.kind === 'fill')).toMatchObject({
      execId: 'F-1',
      // 交易所的手续费符号是付出为负，台账是扣费为正
      fees: [{ kind: 'commission', amount: '0.1', currency: 'USDT' }],
      liquidity: 'taker',
    })
  })

  it('均价不是最小价位的整数倍：取整到最小价位并在备注里说明', async () => {
    const { gateway, trades } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot({ positions: [{ instrument: PERP, qty: '1', avgPrice: '60000.37' }] }))
    expect(trades()[0]).toMatchObject({ price: '60000.4' })
    expect(trades()[0]!.note).toContain('取整')
  })

  it('重连不重复：同一批再来一次，成交、委托、补齐都不再多出来', async () => {
    const { gateway, trades, orders, accounts } = await setup()
    const data = snapshot({
      positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
      orders: [order()],
      fills: [fill()],
    })
    gateway.reports.snapshot(IDENTITY, data)
    gateway.reports.link(IDENTITY, 'disconnected', false)
    expect(accounts()[0]!.venue).toMatchObject({ link: 'disconnected' })
    const before = { trades: trades().length, orders: orders().length }
    gateway.reports.snapshot(IDENTITY, { ...data, at: T + 60_000 })
    expect({ trades: trades().length, orders: orders().length }).toEqual(before)
    expect(accounts()).toHaveLength(1)
    expect(accounts()[0]!.venue).toMatchObject({ link: 'connected', baselined: true, mismatch: [] })
  })

  it('断开只标状态：记录一条不少；再连回来标回已连', async () => {
    const { gateway, trades, orders, accounts } = await setup()
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({ positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }], orders: [order()] }),
    )
    const counts = { trades: trades().length, orders: orders().length }
    gateway.reports.link(IDENTITY, 'disconnected', false)
    expect(accounts()[0]).toMatchObject({ archivedAt: null, venue: { link: 'disconnected' } })
    expect({ trades: trades().length, orders: orders().length }).toEqual(counts)
    gateway.reports.link(IDENTITY, 'connected', false)
    expect(accounts()[0]!.venue).toMatchObject({ link: 'connected' })
  })

  it('同一个 uid 删了连接再加回是同一个账户；不同 uid、不同环境是不同账户', async () => {
    const { gateway, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    const first = accounts()[0]!.id
    gateway.reports.link(IDENTITY, 'disconnected', false)
    // 删连接再加回、重新连上：认 external.ref，还是同一个账户
    gateway.reports.snapshot(IDENTITY, snapshot({ at: T + 1 }))
    expect(accounts().map((item) => item.id)).toEqual([first])
    gateway.reports.snapshot({ ...IDENTITY, ref: 'okx:42:demo', name: 'OKX 42' }, snapshot())
    gateway.reports.snapshot({ ...IDENTITY, ref: 'okx:7700123456:live', env: 'live' }, snapshot())
    gateway.reports.link({ ...IDENTITY, ref: 'okx:42:demo', name: 'OKX 42' }, 'disconnected', false)
    expect(
      accounts()
        .map((item) => [item.external?.ref, item.source, item.venue?.link])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['okx:42:demo', 'sim', 'disconnected'],
      ['okx:7700123456:demo', 'sim', 'connected'],
      ['okx:7700123456:live', 'live', 'connected'],
    ])
  })

  it('断开时没有这个账户就不建；只验过密钥的没有任何回报，账户不进台账（#1660：第一次真正同步后才出现）', async () => {
    const { gateway, accounts } = await setup()
    gateway.reports.link(IDENTITY, 'disconnected', false)
    expect(accounts()).toHaveLength(0)
    gateway.reports.snapshot(IDENTITY, snapshot())
    expect(accounts()).toHaveLength(1)
  })

  it('对不上的只标「与交易所不符」，不自动改：已经补齐过之后交易所持仓变了', async () => {
    const { gateway, trades, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot({ positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }] }))
    const count = trades().length
    // 断线期间交易所那边多开了一张、又多了 ETH 的仓位，而快照里没有对应的成交
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({
        at: T + 60_000,
        positions: [
          { instrument: PERP, qty: '2', avgPrice: '60100' },
          { instrument: ETH, qty: '-5', avgPrice: '3000' },
        ],
      }),
    )
    expect(trades()).toHaveLength(count)
    expect(accounts()[0]!.venue!.mismatch).toEqual([
      { instrument: PERP, ours: '1', theirs: '2' },
      { instrument: ETH, ours: '0', theirs: '-5' },
    ])
    // 之后对上了，标记就清掉
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({
        at: T + 120_000,
        positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
      }),
    )
    expect(accounts()[0]!.venue!.mismatch).toEqual([])
  })

  it('realign 只认外部引擎的账户：交易所账户带了也不改账', async () => {
    const { gateway, trades, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot({ positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }] }))
    const count = trades().length
    gateway.reports.snapshot(IDENTITY, snapshot({ at: T + 60_000, positions: [], realign: true }))
    expect(trades()).toHaveLength(count)
    expect(accounts()[0]!.venue!.mismatch).toEqual([{ instrument: PERP, ours: '1', theirs: '0' }])
  })

  it('合约仓位比目录里的最小下单量还小也算仓位：不标不符，重新对齐不再多记', async () => {
    const { ledger, gateway, trades, accounts } = await setup()
    // 目录的规格来自另一处行情源，最小下单量（0.01）比引擎实际成交的 0.001 大
    ledger.action({ type: 'instrument.upsert', spec: { ...SPECS[PERP]!, dustBelow: '0.01' } }, 'ui')
    const engine: ExchangeIdentity = { ...IDENTITY, provider: 'engine', ref: 'engine:OKX-SANDBOX-001:demo' }
    const data = snapshot({
      fills: [fill({ qty: '0.001' })],
      positions: [{ instrument: PERP, qty: '0.001', avgPrice: '60000' }],
    })
    gateway.reports.snapshot(engine, data)
    for (const step of [1, 2]) gateway.reports.snapshot(engine, { ...data, at: T + step * 60_000, realign: true })
    expect(accounts()[0]!.venue!.mismatch).toEqual([])
    expect(ledger.derive().positions(accounts()[0]!.id)).toMatchObject([{ qty: '0.001' }])
    expect(trades().filter((trade) => trade.kind === 'opening')).toEqual([])
  })

  it('现货不做持仓对账：台账里有现货成交、交易所没有持仓，不标「与交易所不符」', async () => {
    const { gateway, accounts } = await setup()
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({ fills: [fill({ instrument: SPOT, execId: 'S-1', qty: '0.001', price: '60000', time: T - 5000 })] }),
    )
    expect(accounts()[0]!.venue!.mismatch).toEqual([])
    gateway.reports.snapshot(IDENTITY, snapshot({ at: T + 60_000 }))
    expect(accounts()[0]!.venue!.mismatch).toEqual([])
  })

  it('现货有持仓回报也不补：反复对齐不会一笔笔多记', async () => {
    const { gateway, trades, accounts } = await setup()
    const at = (time: number) =>
      snapshot({ at: time, positions: [{ instrument: SPOT, qty: '0.2', avgPrice: '60000' }], realign: true })
    for (const step of [0, 1, 2]) gateway.reports.snapshot(IDENTITY, at(T + step * 60_000))
    expect(trades()).toEqual([])
    expect(accounts()[0]!.venue!.mismatch).toEqual([])
  })

  it('推送的增量：委托状态变化和成交写进去，成交按成交号去重，终态的委托不再改', async () => {
    const { gateway, trades, orders } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot({ orders: [order()] }))
    const push = {
      hedge: false,
      orders: [order({ state: 'filled', filledQty: '1', avgPrice: '59000', updatedAt: T + 5000 })],
      fills: [fill({ execId: 'F-9', exchangeOrderId: 'O-1', price: '59000', time: T + 5000 })],
    }
    gateway.reports.update(IDENTITY, push)
    gateway.reports.update(IDENTITY, push)
    expect(orders()).toMatchObject([{ state: 'filled', filledQty: '1', avgPrice: '59000', endedAt: T + 5000 }])
    expect(trades()).toHaveLength(1)
    expect(trades()[0]).toMatchObject({ execId: 'F-9', orderId: orders()[0]!.id })
    // 终态以后交易所再报同一张（重复、乱序）：不报错、不改
    gateway.reports.update(IDENTITY, { hedge: false, orders: [order({ state: 'canceled' })], fills: [] })
    expect(orders()[0]!.state).toBe('filled')
  })

  it('乱序的旧回报不往回写：已部分成交的单，后到的旧快照（挂着、成交量更少）被丢掉', async () => {
    const { gateway, orders } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot({ orders: [order()] }))
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [order({ state: 'partial', filledQty: '0.6', avgPrice: '59000', updatedAt: T + 6000 })],
      fills: [],
    })
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [order({ state: 'partial', filledQty: '0.3', avgPrice: '59000', updatedAt: T + 5000 })],
      fills: [],
    })
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [order({ state: 'working', updatedAt: T + 4000 })],
      fills: [],
    })
    expect(orders()).toMatchObject([{ state: 'partial', filledQty: '0.6' }])
  })

  it('没有账户时的增量：丢掉，不替交易所建账户（建账户只在连上和验密钥时）', async () => {
    const { gateway, accounts } = await setup()
    expect(gateway.reports.update(IDENTITY, { hedge: false, orders: [order()], fills: [] }).ok).toBe(false)
    expect(accounts()).toHaveLength(0)
  })

  it('不认识的品种：不写，计入 dropped，其余照常', async () => {
    const { gateway, trades } = await setup()
    const outcome = gateway.reports.snapshot(
      IDENTITY,
      snapshot({
        positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
        fills: [fill({ instrument: 'XYZUSDT-PERP.OKX', execId: 'F-2' })],
      }),
    )
    expect(outcome.dropped).toBe(1)
    expect(trades()).toHaveLength(1)
  })

  it('双向持仓（hedge）：只写账户与委托，不写成交、不补齐', async () => {
    const { gateway, trades, orders, accounts } = await setup()
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({
        hedge: true,
        positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
        fills: [fill()],
        orders: [order()],
      }),
    )
    // 界面据 venue.hedge 在账户面板写「对冲持仓模式暂不对账」，不能静默
    expect(accounts()[0]).toMatchObject({ positionMode: 'hedge', venue: { hedge: true, baselined: false } })
    expect(trades()).toHaveLength(0)
    expect(orders()).toHaveLength(1)
  })

  it('数量是基础币：0.03 BTC 开仓后 0.03 BTC 平在 61000，已平盈亏是 30（不是把张数当币算出的 3000）', async () => {
    const { gateway, ledger, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot({ positions: [{ instrument: PERP, qty: '0.03', avgPrice: '60000' }] }))
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [fill({ execId: 'F-9', side: 'sell', qty: '0.03', price: '61000', time: T + 500 })],
    })
    expect(ledger.derive().summary(accounts()[0]!.id)?.closedPnl).toMatchObject([{ amount: '30', currency: 'USDT' }])
  })

  it('服务重启：上次留下的「已连」全部标成断开', async () => {
    const { gateway, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    expect(accounts()[0]!.venue).toMatchObject({ link: 'connected' })
    gateway.reports.startup()
    expect(accounts()[0]!.venue).toMatchObject({ link: 'disconnected' })
  })

  it('交易所账户不接受手工补录成交（界面、导入的写入都被拒）', async () => {
    const { gateway, ledger, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    const added = ledger.action(
      {
        type: 'trade.add',
        account: accounts()[0]!.id,
        trades: [{ instrument: PERP, side: 'buy', qty: '1', price: '60000', time: T }],
      },
      'ui',
    )
    expect(added.ok).toBe(false)
  })

  describe('括号单的认腿缓存（#2341）', () => {
    /** 交易所里挂着的一对止盈止损（共用一个客户端号，占位委托号 bracket:E1，台账里是两张子单）。 */
    async function protectedPair() {
      const rig = await setup()
      const leg = (id: string, exit: 'takeProfit' | 'stopLoss'): ReportedOrder =>
        order({
          exchangeOrderId: 'bracket:E1',
          clientId: null,
          side: 'sell',
          type: exit === 'takeProfit' ? 'limit' : 'market',
          price: exit === 'takeProfit' ? '65000' : null,
          qty: '1',
          note: legComment(BRACKET_TAG, exit),
          // 两张子单靠不同的 createdAt 区分顺序，台账委托号由写入顺序决定
          createdAt: T + (id === 'tp' ? 0 : 1),
        })
      rig.gateway.reports.snapshot(IDENTITY, snapshot({ orders: [leg('tp', 'takeProfit'), leg('sl', 'stopLoss')] }))
      const all = rig.orders()
      const tp = all.find((item) => item.comment === legComment(BRACKET_TAG, 'takeProfit'))!
      const sl = all.find((item) => item.comment === legComment(BRACKET_TAG, 'stopLoss'))!
      // 一项里止盈止损共用止盈那张的客户端号
      return { ...rig, tp, sl, pair: clientOrderIdOf(tp.id) }
    }
    const trigger = (pair: string, patch: Partial<ReportedOrder> = {}): ReportedOrder =>
      order({
        exchangeOrderId: 'TRIG-1',
        clientId: pair,
        side: 'sell',
        type: 'market',
        price: null,
        qty: '1',
        state: 'working',
        filledQty: '0',
        external: false,
        ...patch,
      })

    it('unresolvedSides：括号单触发出来的单还没有 actualSide 才要查；已有 actualSide、已认过腿、不是括号单的都不要', async () => {
      const { gateway, pair } = await protectedPair()
      const pushed = { orders: [trigger(pair)], fills: [] }
      expect(gateway.reports.unresolvedSides(IDENTITY, pushed)).toEqual([pair])
      // 成交先到也一样要问
      const fillOnly = { orders: [], fills: [fill({ execId: 'F-T', exchangeOrderId: 'TRIG-1', clientId: pair })] }
      expect(gateway.reports.unresolvedSides(IDENTITY, fillOnly)).toEqual([pair])
      // 不是我们的括号单：别人的单、没有客户端号的都不问
      expect(
        gateway.reports.unresolvedSides(IDENTITY, { orders: [trigger('kother'), trigger(null as never)], fills: [] }),
      ).toEqual([])
      // 交易所说了触发的是哪一边（orders-algo 推送，或查 order-algo 查到的）：不用再问
      gateway.reports.update(IDENTITY, {
        hedge: false,
        orders: [],
        fills: [],
        algos: [{ clientId: pair, state: 'triggered', at: T, side: 'sl' }],
      })
      expect(gateway.reports.unresolvedSides(IDENTITY, pushed)).toEqual([])
    })

    it('unresolvedSides：这个交易所委托号已经认过腿就不再问', async () => {
      const { gateway, pair } = await protectedPair()
      // 没有 actualSide：按价认一次（零成交又没价，认不出就不记；有成交价才认得出）
      gateway.reports.update(IDENTITY, {
        hedge: false,
        orders: [trigger(pair, { state: 'partial', filledQty: '0.4', avgPrice: '65100', price: '65100' })],
        fills: [],
      })
      expect(gateway.reports.cacheSize().legClaims).toBe(1)
      expect(gateway.reports.unresolvedSides(IDENTITY, { orders: [trigger(pair)], fills: [] })).toEqual([])
    })

    it('子单组全部结束时，sides 和 legClaims 里对应的键被清掉；没结束之前留着', async () => {
      const { gateway, orders, tp, sl, pair } = await protectedPair()
      expect(gateway.reports.cacheSize()).toEqual({ sides: 0, legClaims: 0 })
      // 交易所说触发的是止损
      gateway.reports.update(IDENTITY, {
        hedge: false,
        orders: [],
        fills: [],
        algos: [{ clientId: pair, state: 'triggered', at: T, side: 'sl' }],
      })
      expect(gateway.reports.cacheSize()).toEqual({ sides: 1, legClaims: 0 })
      // 触发出来的单成交了一部分：认到止损，止盈作废；止损还没结束，两张表都留着
      gateway.reports.update(IDENTITY, {
        hedge: false,
        orders: [trigger(pair, { state: 'partial', filledQty: '0.4', avgPrice: '58000' })],
        fills: [],
      })
      expect(orders().find((item) => item.id === sl.id)).toMatchObject({ state: 'partial', filledQty: '0.4' })
      expect(orders().find((item) => item.id === tp.id)!.state).toBe('canceled')
      expect(gateway.reports.cacheSize()).toEqual({ sides: 1, legClaims: 1 })
      // 成交满：整组都结束了，键清掉
      gateway.reports.update(IDENTITY, {
        hedge: false,
        orders: [trigger(pair, { state: 'filled', filledQty: '1', avgPrice: '58000', updatedAt: T + 9 })],
        fills: [],
      })
      expect(orders().find((item) => item.id === sl.id)!.state).toBe('filled')
      expect(gateway.reports.cacheSize()).toEqual({ sides: 0, legClaims: 0 })
    })
  })
})

describe('重连后的成交核对：核全到哪一刻、读多少台账、留多少条（#1992）', () => {
  const DAY = 24 * 3600_000
  /** 交易所给的近 3 天全读到了的一轮。 */
  const whole = (at: number, fills: FillAudit['fills'] = [], patch: Partial<FillAudit> = {}): FillAudit => ({
    from: at - 3 * DAY,
    to: at,
    mark: at - 30_000,
    edge: at - 3 * DAY,
    endpoint: 'GET /x',
    fills,
    gaps: [],
    ...patch,
  })
  const sync = (at: number, fills: ReportedFill[] = [], patch: Partial<FillAudit> = {}) =>
    snapshot({ at, fills, audit: whole(at, fills, patch) })
  const latest = (ledger: Awaited<ReturnType<typeof setup>>['ledger']) =>
    (ledger.queryAll({ kind: 'reconcileRuns' }) as ReconcileRun[]).at(-1)!

  it('异常停机四天（台账里还写着已连）再启动：没核全，跟正常断开四天一样', async () => {
    for (const crashed of [true, false]) {
      const { gateway, ledger } = await setup()
      gateway.reports.snapshot(IDENTITY, sync(T - 4 * DAY))
      expect(latest(ledger).status).toBe('ok')
      if (!crashed) gateway.reports.link(IDENTITY, 'disconnected', false)
      gateway.reports.startup()
      gateway.reports.snapshot(IDENTITY, sync(T, [fill({ time: T - DAY / 2 })]))
      expect(latest(ledger)).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'window' }] })
      // 拉不到的那段写明几号到几号，只写这一次，记录留着
      expect(latest(ledger).gaps![0]).toMatchObject({ from: T - 4 * DAY - 30_000, to: T - 3 * DAY })
      gateway.reports.snapshot(IDENTITY, sync(T + 1000))
      expect(latest(ledger).status).toBe('ok')
    }
  })

  it('核全的那一刻：断开、重连、收推送都留着；没翻到头不动；有差异但读全了照样往前', async () => {
    const { gateway, accounts } = await setup()
    const mark = () => accounts()[0]!.venue?.checkedTo
    gateway.reports.snapshot(IDENTITY, sync(T))
    gateway.reports.link(IDENTITY, 'disconnected', false)
    gateway.reports.link(IDENTITY, 'connected', false)
    gateway.reports.update(IDENTITY, { hedge: false, orders: [], fills: [], balances: BALANCES })
    gateway.reports.snapshot(IDENTITY, snapshot({ at: T + 1000 }))
    gateway.reports.snapshot(IDENTITY, sync(T + 2000, [], { gaps: [{ kind: 'truncated', count: 500 }] }))
    expect(mark()).toBe(T - 30_000)
    gateway.reports.snapshot(IDENTITY, sync(T + 3000, [fill({ price: '60000.05' })]))
    expect(mark()).toBe(T + 3000 - 30_000)
  })

  it('差异带到对上为止：台账后来收下了那一笔、费用也对，就不再带', async () => {
    const { gateway, ledger } = await setup()
    const lost = fill({ execId: 'F-LOST' })
    // 第一次没收下（这一轮的快照里没有它，核对读到了）
    gateway.reports.snapshot(IDENTITY, snapshot({ audit: whole(T, [lost]) }))
    expect(latest(ledger).diffs).toMatchObject([{ kind: 'missing' }])
    gateway.reports.snapshot(IDENTITY, sync(T + 1000))
    expect(latest(ledger)).toMatchObject({ status: 'diff', diffs: [{ kind: 'missing' }], counts: { theirs: 0 } })
    // 收下了，但手续费不一样：换成手续费差异接着带
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [{ ...lost, fee: { amount: '-0.3', currency: 'USDT' } }],
      balances: null,
    })
    gateway.reports.snapshot(IDENTITY, sync(T + 2000))
    expect(latest(ledger).diffs).toMatchObject([{ kind: 'fee', ours: '0.3', theirs: '0.1' }])
    // 交易所这次报的和台账一样：对上了
    gateway.reports.snapshot(
      IDENTITY,
      snapshot({ at: T + 3000, audit: whole(T + 3000, [{ ...lost, fee: { amount: '-0.3', currency: 'USDT' } }]) }),
    )
    expect(latest(ledger)).toMatchObject({ status: 'ok', diffs: [] })
  })

  it('两万笔历史：核对只按成交号查这一轮的几笔，不读全部', async () => {
    const { gateway, ledger } = await setup()
    const old = Array.from({ length: 20_000 }, (_, index) => fill({ execId: `H-${index}`, time: T - 20_000 + index }))
    gateway.reports.snapshot(IDENTITY, sync(T, old))
    let read = 0
    const { queryAll, tradeByExec } = ledger
    ledger.queryAll = (request) => {
      const rows = queryAll(request)
      if (request.kind === 'trades') read += rows.length
      return rows
    }
    ledger.tradeByExec = (...key) => {
      const trade = tradeByExec(...key)
      if (trade) read += 1
      return trade
    }
    gateway.reports.snapshot(IDENTITY, sync(T + 1000))
    expect(read).toBe(0)
    gateway.reports.snapshot(IDENTITY, snapshot({ at: T + 2000, audit: whole(T + 2000, old.slice(0, 3)) }))
    expect(read).toBe(3)
    expect(latest(ledger).counts).toEqual({ ours: 3, theirs: 3, matched: 3 })
  })

  it('核对记录每个账户只留最近的：台账里已有十万条对账记录也写得进新的一条，别种对账记录不动', async () => {
    const { gateway, ledger, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    const account = accounts()[0]!.id
    const run = (layer: 'trades' | 'balance', at: number) => ({
      from: at,
      to: at,
      layer,
      status: 'ok' as const,
      counts: { ours: 0, theirs: 0, matched: 0 },
      diffs: [],
      at,
      endpoint: 'GET /x',
    })
    const adapter = ledger.claimAdapter('test')
    const runs = Array.from({ length: 100_000 }, (_, index) =>
      run(index === 0 ? 'balance' : 'trades', T - 100_000 + index),
    )
    expect(adapter({ type: 'reconcile.add', account, runs })).toMatchObject({ ok: true })
    gateway.reports.snapshot(IDENTITY, sync(T + 1000))
    const kept = ledger.queryAll({ kind: 'reconcileRuns' }) as ReconcileRun[]
    expect(kept.at(-1)!.at).toBe(T + 1000)
    expect(kept.filter((item) => item.layer === 'trades')).toHaveLength(20)
    expect(kept.filter((item) => item.layer === 'balance')).toHaveLength(1)
  })

  it('写着「几号到几号没核」的那条不淘汰，之后从那个边界往后核', async () => {
    const { gateway, ledger } = await setup()
    const mark = T - 10 * DAY
    const from = T - 3 * DAY
    gateway.reports.snapshot(IDENTITY, sync(mark + 30_000))
    gateway.reports.snapshot(IDENTITY, sync(T))
    for (let index = 1; index <= 25; index += 1) gateway.reports.snapshot(IDENTITY, sync(T + index * 1000))
    const runs = ledger.queryAll({ kind: 'reconcileRuns' }) as ReconcileRun[]
    expect(runs.filter((item) => item.gaps?.some((gap) => gap.to === from))).toHaveLength(1)
    expect(runs.at(-1)!.status).toBe('ok')
    expect(runs).toHaveLength(21)
  })

  it('以前同步的账户（没记期初是哪一刻）：比台账最早那笔还早的不入账，也不算漏记', async () => {
    const { gateway, ledger, trades } = await setup()
    const position = [{ instrument: PERP, qty: '3', avgPrice: '60000' }]
    gateway.reports.snapshot(IDENTITY, snapshot({ positions: position, fills: [fill()] }))
    expect(trades()).toHaveLength(2)
    const older = fill({ execId: 'F-0', qty: '2', time: T - 9000 })
    const all = [older, fill()]
    gateway.reports.snapshot(IDENTITY, { ...sync(T + 1000, all), positions: position })
    expect(trades()).toHaveLength(2)
    expect(latest(ledger)).toMatchObject({ status: 'ok', counts: { ours: 1, theirs: 1, matched: 1 } })
  })

  it('快照与增量回报写入资金费流水（含双向持仓），同一交易所编号不重复记账（#2030）', async () => {
    const { gateway, ledger } = await setup()
    const flow = {
      dedupeKey: 'okx:bill:8801',
      time: T,
      kind: 'funding' as const,
      currency: 'USDT',
      amount: '-2.75',
      instrument: PERP,
    }
    const second = { ...flow, dedupeKey: 'okx:bill:8802', time: T + 1000, amount: '1.25' }
    gateway.reports.snapshot(IDENTITY, { ...snapshot({ hedge: true }), cashflows: [flow] })
    gateway.reports.snapshot(IDENTITY, { ...snapshot({ hedge: true }), cashflows: [flow, second] })
    gateway.reports.update(IDENTITY, { ...snapshot({ hedge: true }), cashflows: [second] })
    const cashflows = ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]
    expect(cashflows.map((item) => [item.dedupeKey, item.kind, item.instrument, item.currency, item.amount])).toEqual([
      ['okx:bill:8801', 'funding', PERP, 'USDT', '-2.75'],
      ['okx:bill:8802', 'funding', PERP, 'USDT', '1.25'],
    ])
  })

  it('资金费断点游标与水位同事务落盘：翻页中不推进 fundingCheckedTo，旧账户升级从 checkedTo 起算（#2030）', async () => {
    const { gateway, ledger, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({ fundingCheckedTo: 0, fundingCursor: null })

    const first = {
      dedupeKey: 'okx:bill:9001',
      time: T - 2_000,
      kind: 'funding' as const,
      currency: 'USDT',
      amount: '-1.5',
      instrument: PERP,
    }
    const second = { ...first, dedupeKey: 'okx:bill:9002', time: T - 1_000, amount: '0.5' }
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [],
      balances: null,
      cashflows: [first],
      funding: { cursor: { after: '9001', targetTo: T } },
    })
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({
      fundingCheckedTo: 0,
      fundingCursor: { after: '9001', targetTo: T },
    })
    expect((ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]).map((item) => item.dedupeKey)).toEqual([
      'okx:bill:9001',
    ])

    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [],
      balances: null,
      cashflows: [second],
      funding: { checkedTo: T, cursor: null },
    })
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({ fundingCheckedTo: T, fundingCursor: null })
    expect((ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]).map((item) => item.dedupeKey)).toEqual([
      'okx:bill:9001',
      'okx:bill:9002',
    ])

    // 模拟旧版账户（有 checkedTo，但升级前没有 fundingCheckedTo / fundingCursor）：startup 将水位初始化为 checkedTo
    const account = accounts()[0]!
    const legacyVenue = { ...account.venue! }
    delete legacyVenue.fundingCheckedTo
    delete legacyVenue.fundingCursor
    const adapter = ledger.claimAdapter('test')
    expect(
      adapter({
        type: 'account.update',
        account: account.id,
        patch: { venue: { ...legacyVenue, checkedTo: T + 5_000 } },
      }),
    ).toMatchObject({ ok: true })
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({ fundingCheckedTo: null, fundingCursor: null })
    gateway.reports.startup()
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({
      fundingCheckedTo: T + 5_000,
      fundingCursor: null,
    })
  })

  it('转入转出流水（instrument 为 null）按 dedupeKey 去重写入，游标与水位同事务落盘且旧账户升级不跳过回补', async () => {
    const { gateway, ledger, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({ transferCheckedTo: 0, transferCursor: null })

    const dep = {
      dedupeKey: 'okx:bill:t-1001',
      time: T - 2_000,
      kind: 'deposit' as const,
      currency: 'USDT',
      amount: '500',
      instrument: null,
    }
    const wd = {
      dedupeKey: 'okx:bill:t-1002',
      time: T - 1_000,
      kind: 'withdraw' as const,
      currency: 'USDT',
      amount: '-200',
      instrument: null,
    }
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [],
      balances: null,
      cashflows: [dep],
      transfer: { cursor: { after: 't-1001', targetTo: T } },
    })
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({
      transferCheckedTo: 0,
      transferCursor: { after: 't-1001', targetTo: T },
    })

    // 重复带入 dep + 新增 wd，整轮翻完后才清断点并推 transferCheckedTo
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [],
      balances: null,
      cashflows: [dep, wd],
      transfer: { checkedTo: T, cursor: null },
    })
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({ transferCheckedTo: T, transferCursor: null })
    const cashflows = ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]
    expect(cashflows.map((item) => [item.dedupeKey, item.kind, item.instrument, item.currency, item.amount])).toEqual([
      ['okx:bill:t-1001', 'deposit', null, 'USDT', '500'],
      ['okx:bill:t-1002', 'withdraw', null, 'USDT', '-200'],
    ])

    // 旧版账户升级后没有 transferCheckedTo：startup 不拿 checkedTo 假装已同步转账，留给同步器真实补齐
    const account = accounts()[0]!
    const legacyVenue = { ...account.venue! }
    delete legacyVenue.transferCheckedTo
    delete legacyVenue.transferCursor
    const adapter = ledger.claimAdapter('test')
    expect(
      adapter({
        type: 'account.update',
        account: account.id,
        patch: { venue: { ...legacyVenue, checkedTo: T + 5_000 } },
      }),
    ).toMatchObject({ ok: true })
    gateway.reports.startup()
    expect(gateway.reports.fillsState(IDENTITY)).toMatchObject({
      transferCheckedTo: null,
      transferCursor: null,
    })
  })

  it('已下架品种的资金费在本地缺少品种规格时仍正常入账，transferUnread 标记在快照更新后保留且恢复时清除', async () => {
    const { gateway, ledger, accounts } = await setup()
    gateway.reports.snapshot(IDENTITY, snapshot())

    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [],
      balances: null,
      cashflows: [
        {
          dedupeKey: 'okx:bill:delisted-1',
          time: T - 1_000,
          kind: 'funding',
          currency: 'USDT',
          amount: '-12.5',
          instrument: 'LUNAUSDT-PERP.OKX',
        },
      ],
      transfer: { unread: true },
    })
    const cashflows = ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]
    expect(cashflows.map((item) => [item.dedupeKey, item.kind, item.instrument, item.amount])).toEqual([
      ['okx:bill:delisted-1', 'funding', 'LUNAUSDT-PERP.OKX', '-12.5'],
    ])
    expect(accounts()[0]?.venue?.transferUnread).toBe(true)

    // 重连快照不得擦掉 transferUnread，只有转账同步成功传 unread: false 才清除
    gateway.reports.snapshot(IDENTITY, snapshot())
    expect(accounts()[0]?.venue?.transferUnread).toBe(true)
    gateway.reports.update(IDENTITY, {
      hedge: false,
      orders: [],
      fills: [],
      balances: null,
      transfer: { checkedTo: T, cursor: null, unread: false },
    })
    expect(accounts()[0]?.venue?.transferUnread).toBeUndefined()
  })
})
