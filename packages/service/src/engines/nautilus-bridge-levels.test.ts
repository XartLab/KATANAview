// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineView } from '@katanaview/market/wire/engine'
import type { EngineOrderGateway } from '@katanaview/market/wire/engine-orders'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, defaultInstances, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { RELAX_RULES } from '../trading/ops.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 改计划持仓的止损、止盈价（instance.set_plan_levels，k-atana#4104，接口暂定）。对着假引擎桥（真的本机 WebSocket）。

const ID = 'trend-btc'
let fake: FakeEngine
let bridge: EngineBridge | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  await fake.close()
})

async function setup({ locked = false, old = false } = {}) {
  fake = await startFakeEngine()
  const instances = defaultInstances().map((item) =>
    item.id === ID && !old ? { ...item, plan_levels: { stop: '68000', take_profit: '75000' } } : item,
  )
  const frame = bridgeFrame()
  const strategies = (frame.strategies as object[]).map((row) => ({ ...row, strategy_id: ID, side: 'long' }))
  fake.push({ ...frame, instances, strategies })
  const orders: EngineOrderGateway = {
    gated: () => false,
    locked: () => locked,
    watch: () => () => {},
    backlog: () => [],
    handle: () => {
      throw new Error('no orders here')
    },
  }
  bridge = createEngineBridge({ url: fake.url, stopTimeoutMs: 300, relax: RELAX_RULES })
  bridge.attachOrders?.(orders)
  let view: EngineView | undefined
  bridge.watch((next) => (view = next))
  await until(() => view?.link === 'connected' && view.snapshot != null)
  const levels = () => view!.snapshot!.instances.find((item) => item.id === ID)!.planLevels
  return { bridge, levels }
}
const sent = () => fake.commands.filter((command) => (command as { type: string }).type === 'instance.set_plan_levels')

describe('改止损、止盈价', () => {
  it('收紧：只带要改的项，改成没改成看回执和下一帧', async () => {
    const { bridge, levels } = await setup()
    expect(await bridge.setPlanLevels(ID, { stop: '69000', confirmed: false })).toEqual({ ok: true })
    expect(sent()).toEqual([{ type: 'instance.set_plan_levels', id: ID, stop: '69000' }])
    await until(() => levels()?.stop === '69000')
    expect(levels()).toEqual({ stop: '69000', takeProfit: '75000' })
  })

  it('放宽要确认：引擎的原话带回来，确认后带 confirmed 再发', async () => {
    const { bridge, levels } = await setup()
    const first = await bridge.setPlanLevels(ID, { stop: '67000', confirmed: false })
    expect(first).toMatchObject({
      ok: false,
      message: '放宽要确认',
      loosens: ['止损从 68000 放到 67000，离现价更远，打到时亏得更多'],
    })
    expect(levels()?.stop).toBe('68000')
    expect(await bridge.setPlanLevels(ID, { stop: '67000', confirmed: true })).toEqual({ ok: true })
    expect(sent().at(-1)).toMatchObject({ confirmed: true })
    await until(() => levels()?.stop === '67000')
  })

  it('交易所拒：原因原样带回，旧价不变', async () => {
    const { bridge, levels } = await setup()
    fake.planRefusal = 'OKX 51280: trigger price is wrong'
    expect(await bridge.setPlanLevels(ID, { stop: '69000', confirmed: false })).toEqual({
      ok: false,
      message: 'OKX 51280: trigger price is wrong',
    })
    expect(levels()?.stop).toBe('68000')
  })

  it('take_profit 为 null 是撤掉止盈', async () => {
    const { bridge, levels } = await setup()
    expect(await bridge.setPlanLevels(ID, { takeProfit: null, confirmed: false })).toEqual({ ok: true })
    expect(sent()).toEqual([{ type: 'instance.set_plan_levels', id: ID, take_profit: null }])
    await until(() => levels()?.takeProfit === null)
    expect(levels()?.stop).toBe('68000')
  })

  it('交易锁锁着：收紧照常；放宽即使带了确认也不带 confirmed 转发，回 trading_locked', async () => {
    const { bridge, levels } = await setup({ locked: true })
    expect(await bridge.setPlanLevels(ID, { stop: '69000', confirmed: false })).toEqual({ ok: true })
    await until(() => levels()?.stop === '69000')
    expect(await bridge.setPlanLevels(ID, { stop: '67000', confirmed: true })).toMatchObject({
      ok: false,
      error: 'trading_locked',
    })
    expect(sent().at(-1)).not.toHaveProperty('confirmed')
    expect(levels()?.stop).toBe('69000')
  })

  it('没等到回执：标 unanswered，回执没到之前不发下一条', async () => {
    const { bridge } = await setup()
    fake.ack = { mode: 'silent' }
    expect(await bridge.setPlanLevels(ID, { stop: '69000', confirmed: false })).toMatchObject({ unanswered: true })
    expect(await bridge.setPlanLevels(ID, { stop: '69500', confirmed: false })).toMatchObject({ ok: false })
    expect(sent()).toHaveLength(1)
  })

  it('旧引擎不带 plan_levels：实例上没有这一项', async () => {
    const { levels } = await setup({ old: true })
    expect(levels()).toBeUndefined()
  })
})
