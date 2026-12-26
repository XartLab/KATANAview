// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createLedger, type Account, type Changes, type InstrumentInput, type Order } from '@katanaview/ledger'
import {
  clientOrderIdOf,
  createGateway,
  type ReportedFill,
  type ReportedOrder,
  type VenueIncrement,
} from '@katanaview/execution'
import { createFakeReplayPort } from '@katanaview/execution/testing'
import type { Venue } from '@katanaview/execution/venues'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { MAIN_PRINCIPAL } from '../access.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { FAKE_CREDENTIALS } from '../dev/fake-okx-account.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createTrading } from './ops.ts'
import { openTradingStore } from './store.ts'

// 一阵成交涌进来：落盘和广播的次数跟着批数走，不跟着笔数走；入账结果跟一笔一笔入完全一样。
// 只数次数，不量毫秒（机器忙的时候毫秒说明不了什么）。

const REF = 'BTCUSDT-PERP.OKX'
const T0 = Date.UTC(2026, 11, 26, 2)
const IDENTITY = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX 1', currency: 'USDT' } as const
const SPEC: InstrumentInput = {
  ref: REF,
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0',
}

function order(id: string, side: 'buy' | 'sell', filled: string, patch: Partial<ReportedOrder> = {}): ReportedOrder {
  return {
    exchangeOrderId: id,
    clientId: null,
    instrument: REF,
    side,
    type: 'limit',
    tif: null,
    state: filled === '0' ? 'working' : 'filled',
    qty: '1',
    price: '100',
    filledQty: filled,
    avgPrice: filled === '0' ? null : '100',
    createdAt: T0 - 1000,
    updatedAt: T0,
    external: true,
    ...patch,
  }
}
function fill(id: string, orderId: string, side: 'buy' | 'sell', patch: Partial<ReportedFill> = {}): ReportedFill {
  return {
    execId: id,
    exchangeOrderId: orderId,
    instrument: REF,
    side,
    qty: '1',
    price: '100',
    time: T0,
    fee: { amount: '-0.05', currency: 'USDT' },
    liquidity: 'taker',
    ...patch,
  }
}
const step = (orders: ReportedOrder[], fills: ReportedFill[], patch: Partial<VenueIncrement> = {}): VenueIncrement => ({
  orders,
  fills,
  hedge: false,
  ...patch,
})

/** 开仓、加仓、平掉、反向、部分成交、重报、返佣、挂了又撤、余额推送混在一起。 */
function mixed(count: number): VenueIncrement[] {
  const list: VenueIncrement[] = []
  for (let index = 0; index < count; index += 1) {
    const side = index % 7 < 4 ? ('buy' as const) : ('sell' as const)
    const id = `O${index}`
    const price = String(100 + (index % 13))
    list.push(step([order(id, side, '0')], []))
    if (index % 5 === 0) {
      list.push(
        step([order(id, side, '0.4', { state: 'partial' })], [fill(`F${index}a`, id, side, { qty: '0.4', price })]),
      )
      list.push(step([order(id, side, '1')], [fill(`F${index}b`, id, side, { qty: '0.6', price })]))
    } else if (index % 11 === 0) list.push(step([order(id, side, '0', { state: 'canceled' })], []))
    else {
      const fee = index % 3 === 0 ? { amount: '0.02', currency: 'USDT' } : { amount: '-0.0001', currency: 'BTC' }
      list.push(step([order(id, side, '1', { avgPrice: price })], [fill(`F${index}`, id, side, { price, fee })]))
    }
    // 同一笔又报一次、旧状态晚到
    if (index % 6 === 1) list.push(step([order(id, side, '0')], [fill(`F${index}`, id, side, { price })]))
    if (index % 9 === 0) list.push(step([], [], { balances: { equityUsd: String(1000 + index), items: [] } }))
  }
  return list
}

type Break = (changes: Changes) => boolean

/** 真的 SQLite 库、真的台账和网关；场所是桩，只记下撤了哪些单。 */
async function boot(broken: Break = () => false, held?: { failInflight: number }) {
  const store = openTradingStore({ path: ':memory:' })
  let counter = 0
  const { commitSync } = store.ledgerPort
  const ledger = createLedger({
    now: () => T0,
    newId: () => `n${(counter += 1)}`,
    open: () =>
      Promise.resolve({
        ...store.ledgerPort,
        commitSync: (changes: Changes) => {
          if (broken(changes)) throw new Error('硬盘写不进去')
          return commitSync!(changes)
        },
      }),
  })
  await ledger.ready
  const canceled: string[] = []
  const submitted: { id: string; type: string; qty: string }[] = []
  const logs: string[] = []
  const venue = {
    id: 'stub',
    source: 'sim',
    check: () => ({ ok: true }),
    now: () => T0,
    configure: () => {},
    ...(held ? { brackets: 'emulate' } : {}),
    submit: (order: { id: string; type: string; qty: string }) => {
      submitted.push(order)
      return { ok: true, pending: true }
    },
    cancel: (id: string) => {
      canceled.push(id)
      return { ok: true, pending: true }
    },
    restore: () => ({ ok: true }),
    knows: () => true,
    lastTime: () => T0,
    watch: () => {},
    lastPrice: () => '100',
    dispose: () => {},
    onUpdate: () => () => {},
  } as unknown as Venue
  const gateway = createGateway({
    ledger,
    storage: store.kv,
    replay: createFakeReplayPort().port,
    specFor: (ref) => (ref === REF ? SPEC : null),
    wallNow: () => T0,
    riskPollMs: 0,
    venues: [() => venue],
    transaction: (run) => store.transaction(run),
    log: { info: () => {}, warn: () => {}, error: (_area, message) => logs.push(message) },
    ...(held
      ? {
          inflight: {
            before: (orders: { id: string; accountId: string; venue: string }[]) => {
              if (
                orders.some((order) => order.id !== submitted[0]?.id) &&
                submitted.length > 0 &&
                held.failInflight > 0
              ) {
                held.failInflight -= 1
                throw new Error('在途记录写不进去')
              }
              store.inflight.begin(
                orders.map((order) => ({ orderId: order.id, accountId: order.accountId, venue: order.venue })),
                T0,
              )
              store.commitPoint()
            },
            after: (ids: string[]) => store.inflight.end(ids),
          },
        }
      : {}),
  })
  gateway.reports.snapshot(IDENTITY, { orders: [], fills: [], positions: [], balances: null, hedge: false, at: T0 })
  const account = (ledger.queryAll({ kind: 'accounts' }) as Account[])[0]!.id
  /** 库里的全部记录（含版本号）加派生的仓位与盈亏；随机编号换成第一次出现的次序。 */
  const content = async () => {
    const saved = await store.ledgerPort.load()
    const names = new Map<string, string>()
    const text = JSON.stringify({
      saved,
      memory: ledger.queryAll({ kind: 'trades' }),
      orders: ledger.queryAll({ kind: 'orders' }),
      positions: ledger.derive().positions(account),
      matches: ledger.derive().matches(account),
      summary: ledger.derive().summary(account),
    }).replace(/\bn\d+\b/g, (id) => names.get(id) ?? names.set(id, `#${names.size + 1}`).get(id)!)
    return JSON.parse(text) as unknown
  }
  return { gateway, ledger, store, account, canceled, submitted, logs, content }
}
type World = Awaited<ReturnType<typeof boot>>
const oneByOne = (world: World, list: readonly VenueIncrement[]) => {
  for (const item of list) world.gateway.reports.update(IDENTITY, item)
}

afterEach(() => void vi.restoreAllMocks())

describe('一批成交一起入账', () => {
  it('跟一条一条入比：每条记录、版本号、审计批次、手续费、仓位、已实现盈亏逐项相同', async () => {
    const list = mixed(60)
    const single = await boot()
    oneByOne(single, list)
    const batch = await boot()
    const commits = vi.spyOn(batch.store, 'transaction')
    batch.gateway.reports.updateAll(IDENTITY, list)
    expect(await batch.content()).toEqual(await single.content())
    expect(batch.ledger.queryAll({ kind: 'trades' }).length).toBeGreaterThan(50)
    expect(commits.mock.calls.length).toBe(1)
  })

  it('中途仓位平过一次：旧止损在那一刻就撤，不因为后面又开了仓而留下', async () => {
    const list = [
      step([order('X1', 'sell', '1')], [fill('X1', 'X1', 'sell')]),
      step([order('X2', 'buy', '1')], [fill('X2', 'X2', 'buy')]),
      step([order('X3', 'buy', '1')], [fill('X3', 'X3', 'buy')]),
    ]
    const run = async (write: (world: World) => void) => {
      const world = await boot()
      world.gateway.reports.update(IDENTITY, step([order('A', 'buy', '1')], [fill('A', 'A', 'buy')]))
      const placed = world.gateway.setProtection(world.account, REF, { stopLoss: '90' }, 'ui')
      expect(placed.ok).toBe(true)
      write(world)
      return world
    }
    const single = await run((world) => oneByOne(world, list))
    const batch = await run((world) => void world.gateway.reports.updateAll(IDENTITY, list))
    expect(single.canceled).toHaveLength(1)
    expect(batch.canceled).toEqual(single.canceled)
    expect(await batch.content()).toEqual(await single.content())
  })

  it('止损挂着、仓位一直在：照样并进一个事务，止损不动', async () => {
    const list = Array.from({ length: 30 }, (_, index) => {
      const side = index % 2 ? ('buy' as const) : ('sell' as const)
      return step([order(`O${index}`, side, '1')], [fill(`F${index}`, `O${index}`, side)])
    })
    const world = await boot()
    const open = step([order('A', 'buy', '3', { qty: '3' })], [fill('A', 'A', 'buy', { qty: '3' })])
    world.gateway.reports.update(IDENTITY, open)
    expect(world.gateway.setProtection(world.account, REF, { stopLoss: '90' }, 'ui').ok).toBe(true)
    const commits = vi.spyOn(world.store, 'transaction')
    world.gateway.reports.updateAll(IDENTITY, list)
    expect(commits.mock.calls.length).toBe(1)
    expect(world.canceled).toEqual([])
    expect(world.ledger.derive().positions(world.account)).toMatchObject([{ qty: '3' }])
  })

  it('中途有一条写不进去：那一条的委托和成交都没有，别的一条不少，内存和库一致，错误报出来', async () => {
    const list = Array.from({ length: 20 }, (_, index) =>
      step([order(`O${index}`, 'buy', '1')], [fill(`F${index}`, `O${index}`, 'buy')]),
    )
    let bad = true
    const world = await boot((changes) => bad && (changes.trades ?? []).some((trade) => trade.execId === 'F7'))
    expect(() => world.gateway.reports.updateAll(IDENTITY, list)).toThrow('硬盘写不进去')
    const without = await boot()
    oneByOne(
      without,
      list.filter((_, index) => index !== 7),
    )
    expect(await world.content()).toEqual(await without.content())
    expect((world.ledger.queryAll({ kind: 'orders' }) as Order[]).some((item) => item.exchangeOrderId === 'O7')).toBe(
      false,
    )
    // 交易所再报一次就补上
    bad = false
    oneByOne(world, list.slice(7, 8))
    expect(world.ledger.derive().positions(world.account)).toMatchObject([{ qty: '20' }])
  })

  it('只坏一次（一批的中间）：整批回滚重写，结果跟没坏过一样；新品种的规格也还在', async () => {
    const list = mixed(20)
    let left = 1
    const world = await boot((changes) => {
      if (!(changes.trades ?? []).some((trade) => trade.execId === 'F8') || left === 0) return false
      left -= 1
      return true
    })
    world.gateway.reports.updateAll(IDENTITY, list)
    const single = await boot()
    oneByOne(single, list)
    expect(left).toBe(0)
    expect(await world.content()).toEqual(await single.content())
  })

  it('快照里的成交写不进去：整份快照不算数，不会用补齐的成交顶上', async () => {
    const world = await boot((changes) => (changes.trades ?? []).some((trade) => trade.execId === 'F1'))
    const before = await world.content()
    expect(() =>
      world.gateway.reports.snapshot(IDENTITY, {
        orders: [order('O0', 'buy', '1'), order('O1', 'buy', '1')],
        fills: [fill('F0', 'O0', 'buy'), fill('F1', 'O1', 'buy')],
        positions: [{ instrument: REF, qty: '2', avgPrice: '100' }],
        balances: null,
        hedge: false,
        at: T0,
      }),
    ).toThrow('硬盘写不进去')
    expect(await world.content()).toEqual(before)
  })
})

describe('入账和入账以后的动作分开失败', () => {
  /** 挂一张带代管止损 95 的买单，返回它的客户端号。 */
  async function withStop(failInflight: number, takeProfit?: string) {
    const world = await boot(() => false, { failInflight })
    const placed = world.gateway.place(
      {
        account: world.account,
        instrument: REF,
        side: 'buy',
        type: 'limit',
        qty: '3',
        price: '100',
        stopLoss: '95',
        takeProfit,
      },
      'ui',
    )
    expect(placed.ok, JSON.stringify(placed)).toBe(true)
    const entry = world.submitted[0]!.id
    const part = (index: number) =>
      step(
        [
          order('X', 'buy', String(index), {
            clientId: clientOrderIdOf(entry),
            qty: '3',
            state: index === 3 ? 'filled' : 'partial',
          }),
        ],
        [fill(`F${index}`, 'X', 'buy', { clientId: clientOrderIdOf(entry) })],
      )
    const trades = () => (world.ledger.queryAll({ kind: 'trades' }) as { execId: string }[]).map((item) => item.execId)
    return { ...world, entry, part, trades, stops: () => world.submitted.slice(1) }
  }

  it('第一笔触发的止损没发成：同一批后面的成交照样入账，下一笔时补发，只发一张', async () => {
    const world = await withStop(1)
    world.gateway.reports.updateAll(IDENTITY, [world.part(1), world.part(2)])
    expect(world.trades()).toEqual(['F1', 'F2'])
    world.gateway.reports.updateAll(IDENTITY, [world.part(3)])
    expect(world.trades()).toEqual(['F1', 'F2', 'F3'])
    expect(world.stops()).toMatchObject([{ type: 'stop' }])
    expect(world.logs.join()).toContain('没做成')
  })

  it('一直没有新成交：每秒重试到发出去为止，期间不当成已经发了', async () => {
    const world = await withStop(4)
    world.gateway.reports.updateAll(IDENTITY, [world.part(1)])
    for (let second = 0; second < 3; second += 1) {
      expect(world.stops()).toEqual([])
      expect(world.gateway.unsentStops()).toMatchObject([{ instrument: REF, leg: 'stopLoss' }])
      world.gateway.tick()
    }
    world.gateway.tick()
    expect(world.stops()).toMatchObject([{ type: 'stop', qty: '1' }])
    expect(world.gateway.unsentStops()).toEqual([])
    world.gateway.tick()
    expect(world.stops()).toHaveLength(1)
  })

  it('止盈 105、止损 95，头 3 次都写不进去：止损排在前面，两张都列出来，哪张先成就发哪张', async () => {
    const world = await withStop(3, '105')
    const legs = () => world.gateway.unsentStops().map((item) => item.leg)
    world.gateway.reports.updateAll(IDENTITY, [world.part(1)])
    expect(world.stops()).toEqual([])
    expect(legs()).toEqual(['stopLoss', 'takeProfit'])
    // 第二轮：止损还是写不进去（第 3 次），止盈不等它
    world.gateway.tick()
    expect(world.stops()).toMatchObject([{ type: 'limit' }])
    expect(legs()).toEqual(['stopLoss'])
    world.gateway.tick()
    expect(world.stops()).toMatchObject([{ type: 'limit' }, { type: 'stop' }])
    expect(legs()).toEqual([])
  })

  it('第一次写品种规格失败：两笔都入账，跟委托的关联也在', async () => {
    let left = 1
    const world = await boot((changes) => {
      if (!changes.instruments?.length || left === 0) return false
      left -= 1
      return true
    })
    const list = [
      step([order('A', 'buy', '1')], [fill('F1', 'A', 'buy')]),
      step([order('B', 'buy', '1')], [fill('F2', 'B', 'buy')]),
    ]
    expect(world.gateway.reports.updateAll(IDENTITY, list)).toMatchObject({ ok: true, dropped: 0, fills: 2 })
    const single = await boot()
    oneByOne(single, list)
    expect(left).toBe(0)
    expect(await world.content()).toEqual(await single.content())
  })

  it('只有一条、第一次没写进去：重写一次就在了', async () => {
    let left = 1
    const world = await boot((changes) => Boolean(changes.trades?.length) && (left -= 1) >= 0)
    oneByOne(world, [step([order('A', 'buy', '1')], [fill('F1', 'A', 'buy')])])
    expect(world.ledger.queryAll({ kind: 'trades' })).toHaveLength(1)
  })
})

describe('OKX 账户一次涌进几百笔成交', () => {
  let fake: FakeOkx | null = null
  let live: LiveSources | null = null
  afterEach(async () => {
    live?.close()
    await fake?.close()
    fake = live = null
  })

  async function start() {
    fake = await startFakeOkx()
    live = createLiveSources({
      rest: { baseUrl: fake.url, rateLimit: false },
      stream: { wsUrl: fake.wsUrl, reconnectMs: 20, log: () => {} },
      account: { baseUrl: fake.url, wsUrl: fake.wsUrl },
      vault: createMemoryVault(),
      trading: (scope) => createTrading({ scope, path: ':memory:', replayVenues: ['okx'] }),
    })
    const trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
    await trading.ready
    const seen = new Set<string>()
    let frames = 0
    let linked = false
    trading.host.stream('ledger.watch', {}, {
      role: 'ui',
      signal: new AbortController().signal,
      fail: () => {},
      data: (body: unknown) => {
        frames += 1
        for (const item of body as LedgerWatchItem[]) {
          if (item.type !== 'record') continue
          if (item.kind === 'trades') seen.add((item.record as { execId: string }).execId)
          if (item.kind === 'accounts') linked = (item.record as Account).venue?.link === 'connected'
        }
      },
    } as never)
    const manager = live.account!
    await manager.configure('c1', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
    manager.connect('c1')
    await until(() => linked, '连上')
    const commits = vi.spyOn(DatabaseSync.prototype, 'exec')
    return {
      okx: fake,
      seen,
      frames: () => frames,
      reset: () => {
        frames = 0
        commits.mockClear()
      },
      commits: () => commits.mock.calls.filter(([sql]) => sql === 'COMMIT').length,
    }
  }
  const trade = (okx: FakeOkx, count: number, push: boolean) => {
    for (let index = 0; index < count; index += 1) {
      okx.account.placeOrder({ ordId: `B${index}`, instId: 'BTC-USDT-SWAP', sz: '1' }, { push })
      okx.account.fill(
        `B${index}`,
        { tradeId: `T${index}`, px: '60000', sz: '1', rest: { ts: String(Date.now()) } },
        { push },
      )
    }
  }

  it('断线重连补 300 笔：落盘和广播都只有几次', async () => {
    const t = await start()
    trade(t.okx, 300, false)
    t.reset()
    t.okx.dropSockets('account')
    await until(() => t.seen.size === 300, '补齐')
    expect(t.commits()).toBeLessThan(10)
    expect(t.frames()).toBeLessThan(15)
  })

  it('逐笔推来 300 笔（600 条推送）：落盘和广播的次数远少于推送条数', async () => {
    const t = await start()
    t.reset()
    trade(t.okx, 300, true)
    await until(() => t.seen.size === 300, '推完')
    expect(t.commits()).toBeLessThan(150)
    expect(t.frames()).toBeLessThan(150)
  })
})
