// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  engineOrderFillSchema,
  engineOrderUpdateSchema,
  type EngineOrderFeedItem,
  type EngineOrderGateway,
  type EngineOrderInstance,
  type EngineOrderIntent,
} from '@katanaview/market/wire/engine-orders'
import { type EngineView } from '@katanaview/market/wire/engine'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { RELAX_RULES } from '../trading/ops.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 引擎发来的下单帧（#1490）：对着假引擎桥验证服务的桥怎么收、怎么回、怎么记被拒的单。网关本身是桩，真网关的检查在 execution 与 trading/engine-orders.test.ts。

let fake: FakeEngine
let bridge: EngineBridge | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  await fake.close()
})

async function setup(gateway?: EngineOrderGateway) {
  fake = await startFakeEngine()
  bridge = createEngineBridge({ url: fake.url, relax: RELAX_RULES, now: () => 1_800_000_000_000 })
  const views: EngineView[] = []
  bridge.watch((view) => views.push(view))
  if (gateway) bridge.attachOrders?.(gateway)
  fake.push(bridgeFrame())
  await until(() => views.at(-1)?.snapshot != null && views.at(-1)?.link === 'connected')
  return { views, latest: () => views.at(-1)! }
}

const submit = (extra: Record<string, unknown> = {}) => ({
  v: 2,
  type: 'order.submit',
  instance_id: 'trend-btc',
  client_order_id: 'c-1',
  instrument: 'BTC-USDT-SWAP.OKX',
  side: 'buy',
  order_type: 'market',
  qty: '0.5',
  reduce_only: false,
  ...extra,
})

const UPDATE = {
  type: 'order.update',
  client_order_id: 'c-1',
  venue_order_id: 'V-1',
  status: 'ACCEPTED',
  filled_qty: '0',
  avg_px: null,
  ts: 10,
} as const
const FILL = {
  type: 'order.fill',
  client_order_id: 'c-1',
  venue_order_id: 'V-1',
  trade_id: 'T-1',
  last_qty: '3',
  last_px: '100',
  fee: '0.3',
  fee_currency: 'USDT',
  liquidity: 'maker',
  ts: 11,
} as const

function stub() {
  const listeners = new Set<(items: EngineOrderFeedItem[]) => void>()
  const log: EngineOrderFeedItem[] = []
  const seen: { intent: EngineOrderIntent; instance: EngineOrderInstance | null }[] = []
  let locked = false
  const gateway: EngineOrderGateway = {
    gated: () => true,
    locked: () => locked,
    watch: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    backlog: (since) => log.filter((item) => item.ts > since),
    handle(intent, instance) {
      seen.push({ intent, instance })
      return intent.client_order_id.startsWith('bad')
        ? {
            v: intent.v,
            type: 'order.reject',
            client_order_id: intent.client_order_id,
            reason: 'too big',
            check: 'max_position',
          }
        : { v: intent.v, type: 'order.ack', client_order_id: intent.client_order_id, venue_order_id: 'V-1' }
    },
  }
  /** 网关有了新的更新：留进日志、推给订了的桥。 */
  const emit = (...items: EngineOrderFeedItem[]) => {
    log.push(...items)
    for (const listener of listeners) listener(items)
  }
  /** 交易锁锁上或解开（真的锁在交易模块里，见 trading/engine-orders.test.ts）。 */
  const lock = (value: boolean) => {
    locked = value
  }
  return { gateway, seen, emit, listeners, lock }
}

describe('交易锁锁着时不恢复实例（#1494，ADR 0042 写指令那张表）', () => {
  // 假引擎照状态机回执：trend-btc 在跑、trend-eth 暂停着（bridgeFrame），所以恢复对着 trend-eth 发。
  // 「功能不在就会失败」：把 nautilus-bridge.ts 里 instance('resume') 之前的 orders?.locked() 检查去掉，头一条立刻红（引擎收到了 instance.resume）。
  it('锁着：resume 回 trading_locked，引擎没收到 instance.resume；暂停、停止照常转发', async () => {
    const { gateway, lock } = stub()
    lock(true)
    await setup(gateway)
    await expect(bridge!.instance('resume', 'trend-eth')).resolves.toEqual({
      ok: false,
      error: 'trading_locked',
      message: 'trading is locked; unlock before resuming an instance',
    })
    await expect(bridge!.instance('pause', 'trend-btc')).resolves.toEqual({ ok: true })
    await expect(bridge!.instance('stop', 'trend-btc')).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([
      { type: 'instance.pause', id: 'trend-btc' },
      { type: 'instance.stop', id: 'trend-btc' },
    ])
  })

  it('交易锁不允许新建运行实例，引擎不接收创建命令', async () => {
    const { gateway, lock } = stub()
    await setup(gateway)
    await bridge!.catalog()
    lock(true)
    const result = await bridge!.create({
      catalogId: 'trend_donchian',
      name: 'sol',
      instrument: 'SOL-USDT-SWAP.OKX',
      params: { risk: '10', entry_period: 5 },
    })
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('trading is locked') })
    expect(fake.commands).not.toContainEqual(expect.objectContaining({ type: 'instance.create' }))
  })

  it('解锁以后 resume 照常转发，带回引擎的回执', async () => {
    const { gateway, lock } = stub()
    lock(true)
    await setup(gateway)
    expect(await bridge!.instance('resume', 'trend-eth')).toMatchObject({ ok: false, error: 'trading_locked' })
    expect(fake.commands).toEqual([])
    lock(false)
    await expect(bridge!.instance('resume', 'trend-eth')).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([{ type: 'instance.resume', id: 'trend-eth' }])
  })
})

describe('引擎的下单帧', () => {
  it('收下的单回 ack；网关拿到的实例来自服务自己的快照（账户、状态），不是帧里自报的', async () => {
    const { gateway, seen } = stub()
    await setup(gateway)
    fake.send(submit())
    await until(() => fake.orderReplies.length === 1)
    expect(fake.orderReplies[0]).toMatchObject({ type: 'order.ack', client_order_id: 'c-1', venue_order_id: 'V-1' })
    expect(seen[0]?.instance).toMatchObject({ id: 'trend-btc', account: 'OKX-001', state: 'running', limits: null })
  })

  it('网关拒的单回 reject 带 check，视图里记最近被拒的单', async () => {
    const { gateway } = stub()
    const { latest } = await setup(gateway)
    fake.send(submit({ client_order_id: 'bad-1' }))
    await until(() => fake.orderReplies.length === 1)
    expect(fake.orderReplies[0]).toMatchObject({ type: 'order.reject', check: 'max_position', reason: 'too big' })
    await until(() => (latest().orderRejects?.length ?? 0) === 1)
    expect(latest().orderRejects?.[0]).toMatchObject({
      instance: 'trend-btc',
      clientOrderId: 'bad-1',
      check: 'max_position',
    })
  })

  it('被拒的单记下它的品种和价位（限价取 price，止损取 stop_price），市价单没有价位', async () => {
    const { gateway } = stub()
    const { latest } = await setup(gateway)
    fake.send(submit({ client_order_id: 'bad-lim', order_type: 'limit', price: '60500.5' }))
    fake.send(submit({ client_order_id: 'bad-stp', order_type: 'stop', stop_price: '59000' }))
    fake.send(submit({ client_order_id: 'bad-mkt' }))
    await until(() => (latest().orderRejects?.length ?? 0) === 3)
    const byId = Object.fromEntries((latest().orderRejects ?? []).map((row) => [row.clientOrderId, row]))
    expect(byId['bad-lim']).toMatchObject({ instrumentId: 'BTC-USDT-SWAP.OKX', price: '60500.5' })
    expect(byId['bad-stp']).toMatchObject({ instrumentId: 'BTC-USDT-SWAP.OKX', price: '59000' })
    expect(byId['bad-mkt']?.instrumentId).toBe('BTC-USDT-SWAP.OKX')
    expect(byId['bad-mkt']?.price).toBeUndefined()
  })

  it('改单被拒：查得到原单就带上它的品种和价位，查不到两样都不带', async () => {
    const { gateway } = stub()
    const { latest } = await setup(gateway)
    const [known] = (bridgeFrame() as { orders: Record<string, unknown>[] }).orders
    const order = { ...known, strategy_id: 'trend-btc', client_order_id: 'bad-known' }
    fake.push(bridgeFrame({ orders: [order] }))
    await until(() => latest().snapshot?.orders.some((row) => row.clientOrderId === 'bad-known') === true)
    for (const client_order_id of ['bad-known', 'bad-lost'])
      fake.send({ v: 2, type: 'order.amend', instance_id: 'trend-btc', client_order_id, price: '91' })
    await until(() => (latest().orderRejects?.length ?? 0) === 2)
    const byId = Object.fromEntries((latest().orderRejects ?? []).map((row) => [row.clientOrderId, row]))
    expect(byId['bad-known']).toMatchObject({ instrumentId: 'BTC-USDT-SWAP.OKX', price: '91' })
    expect(byId['bad-lost']).not.toHaveProperty('instrumentId')
    expect(byId['bad-lost']).not.toHaveProperty('price')
  })

  it('不认得的实例：把 null 交给网关，由它拒', async () => {
    const { gateway, seen } = stub()
    await setup(gateway)
    fake.send(submit({ instance_id: 'ghost' }))
    await until(() => seen.length === 1)
    expect(seen[0]?.instance).toBeNull()
  })

  it('形状不对的帧回 reject（check 是 invalid），不进网关', async () => {
    const { gateway, seen } = stub()
    await setup(gateway)
    fake.send(submit({ qty: 0.5 }))
    await until(() => fake.orderReplies.length === 1)
    expect(fake.orderReplies[0]).toMatchObject({ type: 'order.reject', client_order_id: 'c-1', check: 'invalid' })
    expect(seen).toHaveLength(0)
  })

  it('网关没接上时回 reject，不装作收下', async () => {
    await setup()
    fake.send(submit())
    await until(() => fake.orderReplies.length === 1)
    expect(fake.orderReplies[0]).toMatchObject({ type: 'order.reject', check: 'unknown' })
  })

  it('accountGuards：网关说经它的账户标「下单前拦」，其余标「事后守」', async () => {
    const { gateway } = stub()
    const { latest } = await setup(gateway)
    await until(() => latest().accountGuards?.['OKX-001'] === 'before')
    gateway.gated = () => false
    bridge!.attachOrders?.(gateway)
    await until(() => latest().accountGuards?.['OKX-001'] === 'after')
  })

  it('网关的订单更新和成交推给引擎：帧带协议版本，形状过 schema，次序不变', async () => {
    const { gateway, emit } = stub()
    await setup(gateway)
    emit({ ...FILL, ts: 11 }, { ...UPDATE, status: 'PARTIALLY_FILLED', filled_qty: '3', avg_px: '100', ts: 12 })
    await until(() => fake.orderUpdates.length === 2)
    expect(fake.orderUpdates).toEqual([
      { v: 2, ...FILL, ts: 11 },
      { v: 2, ...UPDATE, status: 'PARTIALLY_FILLED', filled_qty: '3', avg_px: '100', ts: 12 },
    ])
    expect(engineOrderFillSchema.safeParse(fake.orderUpdates[0]).success).toBe(true)
    expect(engineOrderUpdateSchema.safeParse(fake.orderUpdates[1]).success).toBe(true)
  })

  it('引擎重连发 order.resume：只补 ts 大于 since 的帧；没收到过发 0 补全部', async () => {
    const { gateway, emit } = stub()
    await setup(gateway)
    emit({ ...UPDATE, ts: 10 }, { ...FILL, ts: 11 }, { ...UPDATE, status: 'FILLED', ts: 12 })
    await until(() => fake.orderUpdates.length === 3)
    fake.orderUpdates.length = 0
    fake.send({ v: 2, type: 'order.resume', since: 10 })
    await until(() => fake.orderUpdates.length === 2)
    expect(fake.orderUpdates.map((frame) => (frame as { ts: number }).ts)).toEqual([11, 12])
    fake.orderUpdates.length = 0
    fake.send({ v: 2, type: 'order.resume', since: 0 })
    await until(() => fake.orderUpdates.length === 3)
    // 形状不对的 resume 不补发
    fake.orderUpdates.length = 0
    fake.send({ v: 2, type: 'order.resume', since: -1 })
    fake.send({ v: 2, type: 'order.resume', since: 12 })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(fake.orderUpdates).toEqual([])
  })

  it('桥关了以后不再订网关的更新', async () => {
    const { gateway, listeners } = stub()
    await setup(gateway)
    expect(listeners.size).toBe(1)
    bridge!.close()
    expect(listeners.size).toBe(0)
  })
})
