// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineOrderGateway, EngineOrderInstance, EngineOrderIntent, EngineView } from '@katanaview/market/wire'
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

function stub() {
  const seen: { intent: EngineOrderIntent; instance: EngineOrderInstance | null }[] = []
  const gateway: EngineOrderGateway = {
    gated: () => true,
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
  return { gateway, seen }
}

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
})
