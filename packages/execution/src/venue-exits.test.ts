// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createMemoryPort } from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { boot, SPOT, T0, type World } from './testing/spot-venue.ts'

// 现货平仓：止损冻结着币，先撤再卖。服务停在半路上，重启以后止损要能挂回（venue-exits.ts）。
// 场所是桩：单只记下来，结果由测试自己回报。OKX 上的整条路径见 service 的 okx-exits.test.ts。

it('现货卖单中有算法父单，平仓不能先撤再按普通单挂回', async () => {
  const env = await boot({ port: createMemoryPort(), counter: 0, now: T0 }, { id: 'okx', qtyStep: '0.01' })
  env.end(env.place({ side: 'buy' }), 'filled')
  env.snapshot('1')
  const id = env.place({
    side: 'sell',
    type: 'limit',
    price: '110',
    slice: { kind: 'twap', szLimit: '0.1', timeInterval: '60', pxLimit: '110', pxSpread: '0' },
  })
  expect(env.gateway.sellSpot(env.account(), SPOT, 'ui', '1', [id]).ok).toBe(false)
  expect(env.orders().find((order) => order.id === id)?.state).toBe('working')
  expect(env.orders()).toHaveLength(2)
})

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
  expect(env.gateway.amend(limit, { qty: '0.81' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
  expect(env.gateway.amend(limit, { qty: '0.8' }, 'ui').ok).toBe(true)
  // 限价单改到 0.8 还没确认：先按 0.8 占着，确认没改成才放
  expect(env.gateway.amend(stop, { qty: '0.21' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
  env.report({ orders: [], fills: [], amendRejected: limit })
  expect(env.gateway.amend(stop, { qty: '0.41' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
  expect(env.gateway.amend(stop, { qty: '0.4' }, 'ui').ok).toBe(true)
  env.report({ orders: [], fills: [], amendRejected: stop })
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

// OKX 的可用余额带着比步长更细的尾数。带最小量的规格以前不取整，平仓和挂回都被自己的规则拒掉，持仓没了保护。
it.each(['filled', 'rejected'] as const)(
  '余额只解冻一半还带尾数：平仓量先取整，平仓 %s 后剩下的有止损',
  async (end) => {
    vi.useFakeTimers({ now: T0 })
    const world: World = { port: createMemoryPort(), counter: 0, now: T0 }
    const env = await boot(world, { qtyStep: '0.00000001', minQty: '0.00001' })
    env.end(env.place({ side: 'buy' }), 'filled')
    env.snapshot('1')
    const stop = env.place({ side: 'sell', type: 'stop', stopPrice: '90', qty: '1' })
    const closed = env.gateway.sellSpot(env.account(), SPOT, 'ui', '1', [stop])
    if (!closed.ok) throw new Error(why(closed))
    env.snapshot('0.50000000001')
    env.end(stop, 'canceled')
    vi.advanceTimersByTime(11_000)
    vi.useRealTimers()
    expect(env.sent.at(-1)).toMatchObject({ id: closed.id, type: 'market', side: 'sell', qty: '0.5' })
    env.end(closed.id!, end)
    expect(env.hung()).toMatchObject([{ stopPrice: '90', qty: '0.5' }])
  },
)

it('改大数量还没确认：另一张卖单按改大后的占用算，确认或拒绝以后按实际的算', async () => {
  const env = await boot()
  env.end(env.place({ side: 'buy' }), 'filled')
  env.snapshot('1')
  const a = env.place({ side: 'sell', type: 'stop', stopPrice: '90', qty: '0.2' })
  const second = (qty: string) =>
    env.gateway.place(
      { account: env.account(), instrument: SPOT, side: 'sell', type: 'stop', stopPrice: '91', qty },
      'ui',
    )
  expect(env.gateway.amend(a, { qty: '0.9' }, 'ui')).toMatchObject({ ok: true })
  expect(second('0.8')).toMatchObject({ ok: false, code: 'position' })
  env.report({ orders: [], fills: [], amendRejected: a })
  expect(second('0.8')).toMatchObject({ ok: true })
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
