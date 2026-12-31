// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type Account, type Order, type Trade, type Trip } from '@katanaview/ledger'
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createTrading, type Trading } from '../trading/ops.ts'
import { engineInstrument, engineReport, reportKey } from './engine-ledger.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 引擎的成交进台账：桥的快照 → 回报（数量乘合约乘数、品种换成我们的写法、手续费符号、备注是实例号）→ 网关 → 台账 → 交易日志。数字是编的。
const T0 = Date.parse('2026-12-17T10:00:00Z')

const order = (id: string, side: 'BUY' | 'SELL', px: string, ts: number) => ({
  client_order_id: id,
  venue_order_id: `OKX-${id}`,
  strategy_id: 'Tsmom-ts_eth',
  instrument_id: 'ETH-USDT-SWAP.OKX',
  order_side: side,
  order_type: 'MARKET',
  order_status: 'FILLED',
  quantity: '2',
  filled_qty: '2',
  price: null,
  trigger_price: null,
  avg_px: px,
  reduce_only: false,
  plan_id: null,
  role: null,
  ts_last: ts,
})
const fill = (id: string, side: 'BUY' | 'SELL', px: string, ts: number) => ({
  trade_id: `T-${id}`,
  client_order_id: id,
  venue_order_id: `OKX-${id}`,
  strategy_id: 'Tsmom-ts_eth',
  instrument_id: 'ETH-USDT-SWAP.OKX',
  order_side: side,
  last_qty: '2',
  last_px: px,
  commission: '0.1',
  commission_currency: 'USDT',
  ts_event: ts,
})
const frame = (filled: 1 | 2) =>
  bridgeFrame({
    engine: { node: 'katana-engine', exec: 'sandbox', venue: 'OKX', state: 'running', ts: T0 + 60_000 },
    account: {
      account_id: 'OKX-SANDBOX-001',
      balances: [{ currency: 'USDT', total: '1E+4', free: '9990', locked: '10' }],
    },
    instruments: [
      { instrument_id: 'ETH-USDT-SWAP.OKX', multiplier: '0.1', price_increment: '0.01', size_increment: '1' },
    ],
    orders: [order('O1', 'BUY', '1400', T0), ...(filled === 2 ? [order('O2', 'SELL', '1450', T0 + 30_000)] : [])],
    fills: [fill('O1', 'BUY', '1400', T0), ...(filled === 2 ? [fill('O2', 'SELL', '1450', T0 + 30_000)] : [])],
    positions:
      filled === 2
        ? []
        : [
            {
              instrument_id: 'ETH-USDT-SWAP.OKX',
              strategy_id: 'Tsmom-ts_eth',
              position_side: 'LONG',
              quantity: '2',
              avg_px_open: '1400',
              realized_pnl: '-0.1',
              unrealized_pnl: '0',
              ts_opened: T0,
            },
          ],
  })

describe('快照换成台账的回报', () => {
  it('已经空仓但成交还缺规格时，不用空仓去反推另一笔平仓', () => {
    const data = engineSnapshotSchema.parse({ ...frame(2), positions: [], instruments: [] })
    expect(engineReport(data, T0)!.data).toMatchObject({ fills: [], unsized: ['ETHUSDT-PERP.OKX'] })
  })

  it('张数乘合约乘数换成基础币，品种换成我们的写法，备注是实例号，手续费按交易所的符号交出', () => {
    const report = engineReport(engineSnapshotSchema.parse(frame(1)), T0 + 60_000)!
    expect(report.identity).toMatchObject({ provider: 'engine', ref: 'engine:OKX-SANDBOX-001:demo', currency: 'USDT' })
    expect(report.data.orders[0]).toMatchObject({
      instrument: 'ETHUSDT-PERP.OKX',
      exchangeOrderId: 'O1',
      qty: '0.2',
      filledQty: '0.2',
      side: 'buy',
      state: 'filled',
      strategy: true,
      note: 'Tsmom-ts_eth',
    })
    expect(report.data.fills[0]).toMatchObject({ qty: '0.2', price: '1400', fee: { amount: '-0.1', currency: 'USDT' } })
    expect(report.data.positions).toEqual([{ instrument: 'ETHUSDT-PERP.OKX', qty: '0.2', avgPrice: '1400' }])
    expect(report.data.balances?.items[0]).toMatchObject({ ccy: 'USDT', equity: '10000' })
    expect(report.specs).toEqual([
      {
        ref: 'ETHUSDT-PERP.OKX',
        kind: 'linear',
        base: 'ETH',
        quote: 'USDT',
        tickSize: '0.01',
        contractSize: '1',
        qtyStep: '0',
      },
    ])
  })

  it('已注册的规范品种按原场所和乘数入账，目录错配、缺失或数量无效时不推断', () => {
    const ref = 'ETHUSDT-PERP.BINANCE'
    const spec = { ref, kind: 'linear' as const, base: 'ETH', quote: 'USDT', contractSize: '1', tickSize: '0.01' }
    const data = engineSnapshotSchema.parse(frame(1))
    for (const row of [...data.instruments, ...data.positions, ...data.orders, ...data.fills]) row.instrumentId = ref
    const resolve = (id: string) => (id === ref ? spec : undefined)
    const report = engineReport(data, T0, resolve)!
    expect(report.data.orders[0]).toMatchObject({ instrument: ref, qty: '0.2', filledQty: '0.2' })
    expect(report.data.fills[0]).toMatchObject({ instrument: ref, qty: '0.2', price: '1400' })
    expect(report.data.positions).toEqual([{ instrument: ref, qty: '0.2', avgPrice: '1400' }])
    expect(engineReport(data, T0, () => ({ ...spec, ref: 'ETHUSDT-PERP.SIM' }))!.data.fills).toEqual([])
    expect(engineReport(data, T0, () => ({ ...spec, kind: 'inverse' }))!.data.fills).toEqual([])
    expect(engineReport(data, T0, () => undefined)!.data).toMatchObject({ fills: [], unsized: [ref] })
    expect(
      engineReport({ ...data, instruments: [...data.instruments, ...data.instruments] }, T0, resolve)!.data.fills,
    ).toEqual([])
    const direct = { ...data, engine: { ...data.engine, exec: 'gateway' } }
    expect(engineReport(direct, T0, resolve)!.data.fills[0]?.qty).toBe('2')
    const unknown = { ...data, engine: { ...data.engine, exec: 'unknown' } }
    expect(engineReport(unknown, T0, resolve)!.data.fills).toEqual([])
    expect(engineReport({ ...data, instruments: [] }, T0, resolve)!.data.unsized).toEqual([ref])
    const invalid = { ...data, instruments: [{ ...data.instruments[0]!, multiplier: '0' }] }
    expect(engineReport(invalid, T0, resolve)!.data).toMatchObject({ orders: [], fills: [], unsized: [ref] })
  })

  it('币本位美元面值不能作为基础币数量入账，缺换算时也不能补平既有仓位', () => {
    const data = engineSnapshotSchema.parse(frame(1))
    for (const row of [...data.instruments, ...data.positions, ...data.orders, ...data.fills])
      row.instrumentId = 'BTC-USD-SWAP.OKX'
    data.instruments[0]!.multiplier = '100'
    expect(engineReport(data, T0)!.data).toMatchObject({
      orders: [],
      fills: [],
      positions: [],
      unsized: ['BTCUSD-PERP.OKX'],
    })
  })

  it('同号成交换了市场、只改价或只改量都要重读回报', () => {
    const data = engineSnapshotSchema.parse(frame(1))
    const key = reportKey(data)
    const first = data.orders[0]!
    expect(reportKey({ ...data, orders: [{ ...first, price: '1410' }] })).not.toBe(key)
    expect(reportKey({ ...data, orders: [{ ...first, quantity: '4' }] })).not.toBe(key)
    expect(reportKey({ ...data, fills: [{ ...data.fills[0]!, instrumentId: 'ETHUSDT-PERP.BINANCE' }] })).not.toBe(key)
  })

  it('实盘的执行端记 live；认不得的品种不报', () => {
    const live = engineReport(
      engineSnapshotSchema.parse(
        bridgeFrame({ engine: { node: 'katana-engine', exec: 'okx-live', venue: 'OKX', state: 'running', ts: 1 } }),
      ),
      1,
    )!
    expect(live.identity.env).toBe('live')
    expect(engineInstrument('600519.XSHG', '0.01')?.ref).toBe('600519.XSHG')
    expect(engineInstrument('ES.CME', '0.25')).toBeNull()
  })
})

let fake: FakeEngine | null = null
let bridge: EngineBridge | null = null
let live: LiveSources | null = null
let abort: AbortController | null = null
afterEach(async () => {
  abort?.abort()
  bridge?.close()
  live?.close()
  await fake?.close()
  fake = bridge = live = abort = null
})

const bridgeLink = () => {
  let link = ''
  bridge?.watch((view) => (link = view.link))()
  return link
}

async function connectLedger() {
  fake = await startFakeEngine()
  const engine = createEngineBridge({ url: fake.url, realignSettleMs: 50 })
  bridge = engine
  live = createLiveSources({
    vault: createMemoryVault(),
    trading: (scope, venues) => createTrading({ scope, path: ':memory:', replayVenues: ['okx'], venues }),
    engine,
  })
  const trading: Trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
  await trading.ready

  const ui = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ui.ready
  const mirror = ui.claimMirror()
  let held: Record<string, unknown[]> = {}
  abort = new AbortController()
  trading.host.stream('ledger.watch', {}, {
    role: 'ui',
    signal: abort.signal,
    fail: () => {},
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') mirror.reset()
        else if (item.type === 'record') (held[item.kind] ??= []).push(item.record)
        else if (item.type === 'synced') {
          mirror.apply(held as never)
          held = {}
        }
      }
    },
  } as never)

  return { trading, ui }
}

it('引擎的一买一卖进了台账：引擎账户、委托记 strategy 与实例号，配成一笔已平的交易', async () => {
  const { ui } = await connectLedger()
  fake!.push(frame(1))
  const account = () =>
    (ui.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.external?.provider === 'engine')
  await until(() => account() !== undefined)
  fake!.push(frame(2))
  const trips = () => ui.queryAll({ kind: 'trips' }) as Trip[]
  await until(() => trips().some((trip) => trip.closeTime !== null))

  expect(account()).toMatchObject({ source: 'sim', currency: 'USDT', external: { ref: 'engine:OKX-SANDBOX-001:demo' } })
  const orders = ui.queryAll({ kind: 'orders', account: account()!.id }) as Order[]
  expect(orders.map((item) => [item.side, item.by, item.comment])).toEqual([
    ['buy', 'strategy', 'Tsmom-ts_eth'],
    ['sell', 'strategy', 'Tsmom-ts_eth'],
  ])
  const [trip] = trips()
  // 毛盈亏 (1450 − 1400) × 0.2 ETH = 10；两笔手续费各 0.1 另记
  expect([trip!.instrument, Number(trip!.pnl), trip!.pnlCurrency]).toEqual(['ETHUSDT-PERP.OKX', 10, 'USDT'])
  expect(trip!.fees.map((fee) => [Number(fee.amount), fee.currency])).toEqual([[0.2, 'USDT']])
  expect(ui.journalRows().map((row) => row.accountId)).toEqual([account()!.id])
})

it('目录在断线期间就绪不能把留在界面的旧快照重新写入台账', async () => {
  const { trading } = await connectLedger()
  const status = () => bridgeLink()
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  const reports: string[] = []
  bridge!.attachLedger({
    ...trading,
    ready: promise,
    reports: {
      ...trading.reports,
      snapshot(identity, data) {
        reports.push(identity.ref)
        return trading.reports.snapshot(identity, data)
      },
    },
  })
  await until(() => status() === 'connected')
  const views: EngineView[] = []
  bridge!.watch((view) => views.push(view))
  fake!.send(frame(1))
  await until(() => !!views.at(-1)?.snapshot)
  fake!.drop()
  await until(() => status() === 'connecting')
  resolve()
  await promise
  expect(reports).toEqual([])
  await until(() => status() === 'connected')
  fake!.send(frame(2))
  await until(() => reports.length === 1)
  expect(reports).toEqual(['engine:OKX-SANDBOX-001:demo'])
})

it('首帧规格缺失，规格补齐后恢复窗口外成交，不拿对账推断补缺口', async () => {
  const { ui } = await connectLedger()
  const engine = fake as FakeEngine
  const first = fill('O1', 'BUY', '1400', T0)
  const last = fill('O2', 'SELL', '1450', T0 + 30_000)
  engine.fillHistory = [first, last]
  const data = { ...frame(2), fills: [last], fills_total: 2, fills_truncated: true }
  engine.push({ ...data, instruments: [] })
  await until(() => engine.commands.length > 0 && ui.queryAll({ kind: 'accounts' }).length > 0)
  const trades = () => ui.queryAll({ kind: 'trades' }) as Trade[]
  expect(trades()).toEqual([])
  engine.push(data)
  await until(() => trades().length >= 2)
  expect(trades().map((trade) => trade.execId)).toEqual(['T-O1', 'T-O2'])
})

it('同址重连等首帧时保留历史成交，收到相同回报也不重复记账（#3162）', async () => {
  const { ui } = await connectLedger()
  const views: EngineView[] = []
  bridge!.watch((view) => views.push(view))
  const current = () => views.at(-1)!
  const trades = () => ui.queryAll({ kind: 'trades' }) as Trade[]
  await until(() => current().link === 'connected')
  fake!.send(frame(1))
  await until(() => trades().length === 1)
  const history = trades()
  fake!.drop()
  await until(() => current().link === 'connecting')
  await until(() => current().link === 'connected')
  expect(current().snapshot).toBeNull()
  expect(trades()).toEqual(history)
  fake!.send(frame(2))
  await until(() => trades().some((trade) => trade.execId === 'T-O2'))
  expect(trades().map((trade) => trade.execId)).toEqual(['T-O1', 'T-O2'])
})

it('历史逐笔和快照按品种、成交号去重，跨市场同号保留两笔', async () => {
  const { ui } = await connectLedger()
  const engine = fake as FakeEngine
  const eth = fill('O1', 'BUY', '1400', T0)
  const other = {
    ...fill('O1', 'BUY', '24.91', T0 + 1000),
    trade_id: eth.trade_id,
    strategy_id: 'cn',
    instrument_id: '600519.XSHG',
    last_qty: '100',
    commission_currency: 'CNY',
  }
  engine.fillHistory = [eth, other]
  engine.push({
    ...frame(1),
    orders: [
      order('O1', 'BUY', '1400', T0),
      {
        ...order('O1', 'BUY', '24.91', T0 + 1000),
        instrument_id: other.instrument_id,
        quantity: '100',
        filled_qty: '100',
        strategy_id: 'cn',
      },
    ],
    fills: [other],
    fills_total: 2,
    fills_truncated: true,
    instruments: [
      { instrument_id: eth.instrument_id, multiplier: '0.1', price_increment: '0.01', size_increment: '1' },
      { instrument_id: other.instrument_id, multiplier: '1', price_increment: '0.01', size_increment: '1' },
    ],
  })
  const trades = () => ui.queryAll({ kind: 'trades' }) as Trade[]
  await until(() => trades().some((trade) => trade.instrument === other.instrument_id))
  expect(
    trades()
      .filter((trade) => trade.execId === eth.trade_id)
      .map((trade) => trade.instrument)
      .sort(),
  ).toEqual([other.instrument_id, 'ETHUSDT-PERP.OKX'])
  const orders = ui.queryAll({ kind: 'orders' }) as Order[]
  expect(orders.filter((x) => x.exchangeOrderId === 'O1')).toHaveLength(2)
  for (const trade of trades().filter((x) => x.execId === eth.trade_id)) {
    expect(orders.find((x) => x.id === trade.orderId)).toMatchObject({
      exchangeOrderId: 'O1',
      instrument: trade.instrument,
      comment: trade.instrument === other.instrument_id ? 'cn' : 'Tsmom-ts_eth',
    })
  }
})

it('长跑引擎的快照只带最近的成交：新台账先分页取全历史，持仓与成交都对，不靠对账补推断成交', async () => {
  const { ui } = await connectLedger()
  const engine = fake as FakeEngine
  const history = [
    fill('O1', 'BUY', '1400', T0),
    { ...fill('O2', 'SELL', '1450', T0 + 30_000), last_qty: '1' },
    ...Array.from({ length: 2 }, (_, index) => ({
      ...fill(`F${index}`, 'BUY', '1400', T0 + 40_000 + index),
      last_qty: '1',
    })),
  ]
  engine.fillHistory = history
  // 快照只剩最后两笔买（窗口之外是 O1 买 2、O2 卖 1）；引擎的净仓位是多 3 张
  engine.push({
    ...frame(1),
    fills: history.slice(2),
    fills_total: history.length,
    fills_truncated: true,
    positions: [
      {
        instrument_id: 'ETH-USDT-SWAP.OKX',
        strategy_id: 'Tsmom-ts_eth',
        position_side: 'LONG',
        quantity: '3',
        avg_px_open: '1400',
        realized_pnl: '0',
        unrealized_pnl: '0',
        ts_opened: T0,
      },
    ],
  })
  const account = () =>
    (ui.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.external?.provider === 'engine')
  const trades = () => (account() ? (ui.queryAll({ kind: 'trades', account: account()!.id }) as Trade[]) : [])
  await until(() => trades().length >= history.length)
  expect(engine.commands).toEqual([{ type: 'fills', after: 0, limit: 1000 }])
  expect(trades().map((item) => [item.side, item.execId])).toEqual(
    expect.arrayContaining(history.map((item) => [item.order_side === 'BUY' ? 'buy' : 'sell', item.trade_id])),
  )
  expect(trades().some((item) => item.execId?.startsWith('reconcile:'))).toBe(false)
  expect(account()!.venue).toMatchObject({ baselined: true, mismatch: [] })
})

it('漏收了平仓成交、引擎重启后又不再报它：以引擎的仓位为准补平，不再标不符', async () => {
  const { ui } = await connectLedger()
  const engine = fake as FakeEngine
  const account = () =>
    (ui.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.external?.provider === 'engine')
  const trades = () => (account() ? (ui.queryAll({ kind: 'trades', account: account()!.id }) as Trade[]) : [])
  engine.push(frame(1))
  await until(() => trades().length === 1)
  engine.drop()
  // 重启后的引擎：空仓，成交历史也清了
  await until(() => bridgeLink() === 'connecting')
  engine.push({ ...frame(2), orders: [], fills: [], positions: [] })
  await until(() => bridgeLink() === 'connected')
  const beat = setInterval(() => engine.push({ ...frame(2), orders: [], fills: [], positions: [] }), 20)
  await until(() => trades().length === 2)
  await until(() => account()!.venue!.mismatch.length === 0)
  clearInterval(beat)
  expect(trades().map((item) => [item.side, item.qty, item.execId?.startsWith('reconcile:')])).toEqual([
    ['buy', '0.2', false],
    ['sell', '0.2', true],
  ])
  expect(trades()[1]!.note).toContain('漏收了引擎的成交')
})

it('实例删了、仓还在，引擎不再给这个品种的规格：不当成空仓补平，标不符', async () => {
  const { ui } = await connectLedger()
  const engine = fake as FakeEngine
  const account = () =>
    (ui.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.external?.provider === 'engine')
  const trades = () => (account() ? (ui.queryAll({ kind: 'trades', account: account()!.id }) as Trade[]) : [])
  engine.push(frame(1))
  await until(() => trades().length === 1)
  engine.drop()
  await until(() => bridgeLink() === 'connecting')
  const orphan = { ...frame(1), instruments: [] }
  engine.push(orphan)
  await until(() => bridgeLink() === 'connected')
  // 重连后的补齐要等 50 毫秒：推够十几帧，确认补齐那一轮真的跑过
  for (let step = 0; step < 15; step += 1) {
    engine.push(orphan)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  await until(() => account()!.venue!.mismatch.length === 1)
  expect(account()!.venue!.mismatch[0]).toMatchObject({ instrument: 'ETHUSDT-PERP.OKX', ours: '0.2' })
  expect(trades().map((item) => item.execId)).toEqual(['T-O1'])
})
