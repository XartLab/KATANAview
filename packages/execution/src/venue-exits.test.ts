// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  createLedger,
  createMemoryPort,
  type Account,
  type InstrumentInput,
  type LedgerPort,
  type Order,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { OrderRequest, Venue, VenueOrderIn, VenueUpdate } from './types.ts'

// 现货平仓：止损冻结着币，先撤再卖。服务停在半路上，重启以后止损要能挂回（venue-exits.ts）。
// 场所是桩：单只记下来，结果由测试自己回报。OKX 上的整条路径见 service 的 okx-exits.test.ts。

const SPOT = 'C1USDT'
const SPEC: InstrumentInput = {
  ref: SPOT,
  kind: 'spot',
  base: 'C1',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0',
}
const T0 = Date.UTC(2026, 11, 18, 2)
const IDENTITY = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX 1', currency: 'USDT' } as const

type World = { port: LedgerPort; counter: number; now: number }

async function boot(world: World) {
  const sent: VenueOrderIn[] = []
  let online = true
  let listener: ((update: VenueUpdate) => void) | null = null
  const ledger = createLedger({
    open: () => Promise.resolve(world.port),
    now: () => world.now,
    newId: () => `l${(world.counter += 1)}`,
  })
  await ledger.ready
  const venue = {
    id: 'stub',
    source: 'sim',
    nativeBracket: true,
    check: () => (online ? { ok: true } : { ok: false, code: 'venue', message: { id: 'test.off', message: '没连上' } }),
    now: () => world.now,
    configure: () => {},
    submit: (input: VenueOrderIn) => {
      sent.push(input)
      return { ok: true, pending: true }
    },
    amend: () => ({ ok: true, pending: true }),
    cancel: () => ({ ok: true, pending: true }),
    restore: () => ({ ok: true }),
    knows: () => true,
    lastTime: () => world.now,
    watch: () => {},
    lastPrice: () => '100',
    dispose: () => {},
    onUpdate: (next: (update: VenueUpdate) => void) => {
      listener = next
      return () => {}
    },
  } as unknown as Venue
  const gateway = createGateway({
    ledger,
    storage: { getItem: () => null, setItem: () => {} },
    replay: createFakeReplayPort().port,
    specFor: (ref) => (ref === SPOT ? SPEC : null),
    wallNow: () => world.now,
    riskPollMs: 0,
    venues: [() => venue],
  })
  const snapshot = (available?: string) =>
    gateway.reports.snapshot(IDENTITY, {
      orders: [],
      fills: [],
      positions: [],
      balances:
        available === undefined
          ? null
          : { equityUsd: '100', items: [{ ccy: 'C1', equity: '1', available, frozen: '0', equityUsd: '100' }] },
      hedge: false,
      at: world.now,
    })
  snapshot()
  const account = () => (ledger.queryAll({ kind: 'accounts' }) as Account[])[0]!.id
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  const end = (id: string, state: 'filled' | 'canceled' | 'rejected', confirmed = true) => {
    world.now += 100
    const { qty, side } = orders().find((order) => order.id === id)!
    const filled = state === 'filled'
    listener!({
      fills: filled
        ? [
            {
              orderId: id,
              accountId: account(),
              instrument: SPOT,
              side,
              qty,
              price: '100',
              time: world.now,
              execId: id,
              fees: [],
            },
          ]
        : [],
      orders: [
        { orderId: id, state, filledQty: filled ? qty : '0', avgPrice: filled ? '100' : null, endedAt: world.now },
      ],
      ...(state === 'canceled' && confirmed ? { cancelConfirmed: [id] } : {}),
    } as unknown as VenueUpdate)
  }
  const place = (request: Pick<OrderRequest, 'side'> & Partial<OrderRequest>) => {
    const placed = gateway.place({ account: account(), instrument: SPOT, type: 'market', qty: '1', ...request }, 'ui')
    if (!placed.ok) throw new Error(why(placed))
    return placed.id!
  }
  const hung = () => orders().filter((order) => order.type === 'stop' && order.state === 'working')
  const setOnline = (next: boolean) => void (online = next)
  return { gateway, ledger, sent, end, place, account, orders, hung, snapshot, setOnline }
}

it.each(['1', undefined])('可用余额 %s，零成交买单的附属止损不占用现货平仓量', async (available) => {
  const env = await boot({ port: createMemoryPort(), counter: 0, now: T0 })
  env.end(env.place({ side: 'buy' }), 'filled')
  env.snapshot(available)
  const parent = env.place({ side: 'buy', type: 'limit', price: '95', stopLoss: '90' })
  expect(env.hung()).toMatchObject([{ parentId: parent }])
  expect(env.gateway.close(env.account(), SPOT, 'ui')).toMatchObject({ ok: true })
  expect(env.sent).toMatchObject([{ side: 'buy' }, { id: parent }, { side: 'sell', type: 'market', qty: '1' }])
})

it.each([undefined, '0.6'])('交易所已确认可卖，快照 %s 时不重扣期初币或止损冻结量', async (available) => {
  const env = await boot({ port: createMemoryPort(), counter: 0, now: T0 })
  if (available) {
    env.snapshot('1')
    env.place({ side: 'sell', type: 'stop', stopPrice: '90', qty: '0.4' })
    env.snapshot(available)
  }
  expect(env.gateway.sellSpot(env.account(), SPOT, 'ui', '0.6', [])).toMatchObject({ ok: true })
  expect(env.sent.at(-1)).toMatchObject({ side: 'sell', type: 'market', qty: '0.6', reduceOnly: true })
})

it('零成交买单的附属止损不挡普通卖单，实际超卖仍拒绝', async () => {
  const env = await boot({ port: createMemoryPort(), counter: 0, now: T0 })
  env.end(env.place({ side: 'buy' }), 'filled')
  env.place({ side: 'buy', type: 'limit', price: '95', stopLoss: '90' })
  const limit = env.place({ side: 'sell', type: 'limit', price: '110', qty: '1' })
  expect(env.gateway.amend(limit, { qty: '1.01' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
})

it('现货限价单改量只加回自己冻结的余额，条件单不重复加回', async () => {
  const env = await boot({ port: createMemoryPort(), counter: 0, now: T0 })
  env.snapshot('1')
  const limit = env.place({ side: 'sell', type: 'limit', price: '110', qty: '0.6' })
  env.snapshot('0.4')
  const stop = env.place({ side: 'sell', type: 'stop', stopPrice: '90', qty: '0.2' })
  expect(env.gateway.amend(limit, { qty: '0.8' }, 'ui').ok).toBe(true)
  expect(env.gateway.amend(limit, { qty: '0.81' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
  expect(env.gateway.amend(stop, { qty: '0.4' }, 'ui').ok).toBe(true)
  expect(env.gateway.amend(stop, { qty: '0.41' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
  env.snapshot('0')
  expect(env.gateway.amend(stop, { qty: '0.1' }, 'ui').ok).toBe(true)
})

it.each([{ takeProfit: '110', stopLoss: '90' }, { stopLoss: '90' }])(
  '随单保护 %j 占满余额，再挂独立止损要拒',
  async (exits) => {
    const env = await boot({ port: createMemoryPort(), counter: 0, now: T0 })
    env.end(env.place({ side: 'buy', type: 'limit', price: '100', ...exits }), 'filled')
    env.snapshot('1')
    const request = {
      account: env.account(),
      instrument: SPOT,
      side: 'sell',
      type: 'stop',
      stopPrice: '91',
      qty: '1',
    } as const
    expect(env.gateway.place(request, 'ui')).toMatchObject({ ok: false, code: 'position' })
  },
)

it('接入前就有 0.4 币：平仓被拒、一个没卖，原来 1 币的止损原样挂回', async () => {
  const env = await boot({ port: createMemoryPort(), counter: 0, now: T0 })
  env.end(env.place({ side: 'buy', qty: '0.6' }), 'filled')
  env.snapshot('1')
  const stop = env.place({ side: 'sell', type: 'stop', stopPrice: '90', qty: '1' })
  expect(env.gateway.sellSpot(env.account(), SPOT, 'ui', '1', [stop])).toMatchObject({ ok: true })
  env.end(stop, 'canceled')
  env.end(env.sent.at(-1)!.id, 'rejected')
  expect(env.hung()).toMatchObject([{ stopPrice: '90', qty: '1' }])
})

/** 买 1 个、挂好止损、点了平仓，止损已经撤掉。 */
async function closing(confirmed = true) {
  const world: World = { port: createMemoryPort(), counter: 0, now: T0 }
  const env = await boot(world)
  env.end(env.place({ side: 'buy' }), 'filled')
  const stop = env.place({ side: 'sell', type: 'stop', stopPrice: '90' })
  const closed = env.gateway.close(env.account(), SPOT, 'ui')
  if (!closed.ok) throw new Error(why(closed))
  expect(env.sent).toHaveLength(2)
  env.end(stop, 'canceled', confirmed)
  expect(env.sent.at(-1)).toMatchObject({ id: closed.id, side: 'sell', type: 'market', qty: '1' })
  const restart = async () => {
    env.gateway.dispose()
    await env.ledger.flush()
    world.now += 3_600_000
    return boot(world)
  }
  return { ...env, world, stop, closeId: closed.id!, restart }
}

describe('现货平仓停在半路', () => {
  it('止损撤了、卖单没有结果时服务重启：核实卖单没成以后，止损按原价挂回，只挂一次', async () => {
    const env = await (await closing()).restart()
    const closeId = env.orders().find((order) => order.freed)!.id
    expect(env.hung()).toEqual([])
    env.end(closeId, 'rejected')
    env.snapshot()
    expect(env.hung()).toMatchObject([
      {
        stopPrice: '90',
        qty: '1',
        side: 'sell',
        freed: [{ id: env.orders().find((order) => order.state === 'canceled')!.id }],
      },
    ])
    expect(env.sent).toHaveLength(1)
  })

  it('没连上的时候不白试：连上、对过账再挂回', async () => {
    const env = await closing()
    env.setOnline(false)
    env.end(env.closeId, 'rejected')
    expect(env.hung()).toEqual([])
    env.setOnline(true)
    env.snapshot()
    expect(env.hung()).toMatchObject([{ stopPrice: '90', freed: [{ id: env.stop }] }])
  })

  it('重启以前交易所没确认止损是我们撤掉的：不挂，记下这笔没有止损', async () => {
    vi.useFakeTimers()
    const env = await (await closing(false)).restart()
    const closeId = env.orders().find((order) => order.freed)!.id
    env.end(closeId, 'rejected')
    env.snapshot()
    vi.advanceTimersByTime(10_000)
    vi.useRealTimers()
    expect(env.hung()).toEqual([])
    expect(env.orders().find((order) => order.id === closeId)?.lostStop).toBeTruthy()
  })

  it('余额只解冻了一半：卖掉能卖的，剩下的一半止损按原价挂回', async () => {
    vi.useFakeTimers()
    const world: World = { port: createMemoryPort(), counter: 0, now: T0 }
    const env = await boot(world)
    env.end(env.place({ side: 'buy' }), 'filled')
    env.snapshot('1')
    const stop = env.place({ side: 'sell', type: 'stop', stopPrice: '90' })
    env.snapshot('0')
    const closed = env.gateway.close(env.account(), SPOT, 'ui')
    env.end(stop, 'canceled')
    env.snapshot('0.5')
    expect(env.sent).toHaveLength(2)
    vi.advanceTimersByTime(10_000)
    vi.useRealTimers()
    expect(env.sent.at(-1)).toMatchObject({ type: 'market', side: 'sell', qty: '0.5' })
    env.end((closed as { id: string }).id, 'filled')
    expect(env.hung()).toMatchObject([{ stopPrice: '90', qty: '0.5' }])
  })

  it('平掉了就不挂回；再买入，旧止损也不会冒出来', async () => {
    const env = await closing()
    env.end(env.closeId, 'filled')
    env.end(env.place({ side: 'buy' }), 'filled')
    env.snapshot()
    expect(env.hung()).toEqual([])
    const again = await env.restart()
    expect(again.hung()).toEqual([])
  })
})
