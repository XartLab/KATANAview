// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineView } from '@katanaview/market/wire/engine'
import type { InstanceBudget } from '@katanaview/market/wire/engine-budget'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { RELAX_RULES } from '../trading/ops.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 挂策略（k-atana attach.py）：服务问引擎的 catalog、按它先查再转发 instance.create、存额度；删实例连额度一起删。对着假引擎桥（真的本机 WebSocket）。

const BUDGET: InstanceBudget = { maxPosition: '1', maxOrderNotional: '1000', drawdownStop: '100' }
const REQUEST = {
  catalogId: 'trend_donchian',
  name: 'sol',
  instrument: 'SOL-USDT-SWAP.OKX',
  params: { risk: '10', entry_period: 5 },
}

let fake: FakeEngine
let bridge: EngineBridge | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  await fake.close()
})

async function setup(attachTimeoutMs = 2000, frame = bridgeFrame()) {
  fake = await startFakeEngine()
  bridge = createEngineBridge({ url: fake.url, stopTimeoutMs: 2000, attachTimeoutMs, relax: RELAX_RULES })
  const views: EngineView[] = []
  bridge.watch((view) => views.push(view))
  fake.push(frame)
  await until(() => views.at(-1)?.snapshot != null && views.at(-1)?.link === 'connected')
  return { latest: () => views.at(-1)!, bridge }
}

describe('挂策略', () => {
  it('catalog：问引擎，回驼峰的策略与账户品种', async () => {
    const { bridge } = await setup()
    const result = await bridge.catalog()
    expect(result.ok && result.catalog.strategies.map((item) => [item.id, item.attachable])).toEqual([
      ['trend_donchian', true],
      ['gold_tsmom', false],
    ])
    expect(result.ok && result.catalog.venues[0]?.account).toBe('OKX-001')
  })

  it('create：过了服务的检查才转发；成功带新编号，额度立刻生效，新实例随下一帧出现', async () => {
    const { bridge, latest } = await setup()
    const result = await bridge.create({ ...REQUEST, budget: BUDGET })
    expect(result).toMatchObject({ ok: true, id: 'Trend-sol', budget: { ok: true, effect: 'applied' } })
    expect(fake.commands.at(-1)).toEqual({
      type: 'instance.create',
      id: 'sol',
      catalog_id: 'trend_donchian',
      instrument: 'SOL-USDT-SWAP.OKX',
      params: REQUEST.params,
    })
    await until(() => latest().snapshot?.instances.some((item) => item.id === 'Trend-sol') === true)
    expect(latest().budgets['Trend-sol']?.budget).toEqual(BUDGET)
  })

  it('create：参数、品种不对的服务自己拦下，按字段回原因，不发给引擎', async () => {
    const { bridge } = await setup()
    const result = await bridge.create({
      ...REQUEST,
      instrument: 'DOGE-USDT-SWAP.OKX',
      params: { entry_period: 1, nope: true },
    })
    expect(result).toMatchObject({
      ok: false,
      error: 'invalid',
      fields: { instrument: expect.any(String), entry_period: 'must be >= 2', nope: 'unknown parameter' },
    })
    expect(fake.commands.filter((command) => (command as { type: string }).type === 'instance.create')).toEqual([])
  })

  it('create：引擎拒的（品种已归别的实例）原样回原因，不存额度', async () => {
    const { bridge, latest } = await setup()
    const result = await bridge.create({ ...REQUEST, instrument: 'BTC-USDT-SWAP.OKX', budget: BUDGET })
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('trend-btc') })
    expect(latest().budgets['Trend-sol']).toBeUndefined()
  })

  it('create：引擎不回执就按超时失败', async () => {
    const { bridge } = await setup(300)
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    expect(await bridge.create(REQUEST)).toMatchObject({ ok: false, message: expect.stringContaining('within') })
  })

  it('remove：停了的才删；删了额度一起删', async () => {
    const { bridge, latest } = await setup()
    await bridge.create({ ...REQUEST, budget: BUDGET })
    expect(await bridge.instance('remove', 'Trend-sol')).toMatchObject({ ok: false })
    expect(await bridge.instance('stop', 'Trend-sol')).toEqual({ ok: true })
    expect(await bridge.instance('remove', 'Trend-sol')).toEqual({ ok: true })
    expect(latest().budgets['Trend-sol']).toBeUndefined()
    await until(() => latest().snapshot?.instances.every((item) => item.id !== 'Trend-sol') === true)
  })
})

describe('解除引擎账户', () => {
  it('引擎连着且快照里还在管它：不给解除；不归它管的无所谓', async () => {
    // 默认帧是回放，不管任何账户；这里要模拟盘
    const engine = { node: 'katana-engine', exec: 'demo', venue: 'OKX', state: 'running', ts: 1_790_000_000_000 }
    const { bridge, latest } = await setup(2000, bridgeFrame({ engine }))
    const managed = latest().snapshot!.instances[0]!.account
    expect(bridge.releaseAccount({ id: managed, name: managed, external: null })).toBe(false)
    expect(bridge.releaseAccount({ id: 'mine', name: 'mine', external: null })).toBe(true)
  })
})
