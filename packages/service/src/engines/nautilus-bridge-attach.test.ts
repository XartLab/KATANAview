// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineView } from '@katanaview/market/wire/engine'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, defaultInstances, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import type { LaunchRecord } from '@katanaview/market/wire/engine-launch'
import { TEST_BACKTEST } from '@katanaview/market/wire/engine-launch-test-support'
import { parseRecordData, type RecordData } from './instance-records.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 挂策略（k-atana attach.py）：服务问引擎的 catalog、按它先查再转发 instance.create、存额度；删实例连额度一起删。对着假引擎桥（真的本机 WebSocket）。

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

async function setup(attachTimeoutMs = 2000) {
  fake = await startFakeEngine()
  bridge = createEngineBridge({ url: fake.url, stopTimeoutMs: 2000, attachTimeoutMs })
  const views: EngineView[] = []
  bridge.watch((view) => views.push(view))
  fake.push(bridgeFrame())
  await until(() => views.at(-1)?.snapshot != null && views.at(-1)?.link === 'connected')
  return { latest: () => views.at(-1)!, bridge }
}

describe('挂策略', () => {
  it('catalog：问引擎，回驼峰的策略与账户品种', async () => {
    const { bridge } = await setup()
    const result = await bridge.catalog()
    expect(result.ok && result.catalog.strategies.map((item) => [item.id, item.attachable])).toEqual([
      ['trend_donchian', true],
      ['tv_signal', true],
      ['gold_tsmom', false],
    ])
    expect(result.ok && result.catalog.venues[0]?.account).toBe('OKX-001')
  })

  it('create：过了服务的检查才转发；成功带新编号，额度立刻生效，新实例随下一帧出现', async () => {
    const { bridge, latest } = await setup()
    const result = await bridge.create({ ...REQUEST, drawdownStop: '100' })
    expect(result).toMatchObject({ ok: true, id: 'Trend-sol' })
    expect(fake.commands.at(-1)).toEqual({
      type: 'instance.create',
      id: 'sol',
      catalog_id: 'trend_donchian',
      instrument: 'SOL-USDT-SWAP.OKX',
      params: REQUEST.params,
      drawdown_stop: '100',
    })
    await until(() => latest().snapshot?.instances.some((item) => item.id === 'Trend-sol') === true)
  })

  it('别的密钥的变量名不发给引擎：预估和挂策略都在服务这里拒', async () => {
    const { bridge } = await setup()
    const request = {
      catalogId: 'tv_signal',
      name: 'ai',
      instrument: 'SOL-USDT-SWAP.OKX',
      params: { model_key_env: 'OKX_API_KEY' },
    }
    await bridge.catalog()
    const sent = fake.commands.length
    expect(await bridge.preview(request)).toMatchObject({ ok: false, message: /^model_key_env: / })
    expect(await bridge.create(request)).toMatchObject({ ok: false, error: 'invalid' })
    expect(fake.commands).toHaveLength(sent)
  })

  it('volumes：引擎排好的名次原样回；旧引擎说读不到', async () => {
    const { bridge } = await setup()
    const result = await bridge.volumes()
    expect(result.ok && result.instruments.slice(0, 2)).toEqual([
      { instrumentId: 'BTC-USDT-SWAP.OKX', quoteVolume24h: '4200000000' },
      { instrumentId: 'ETH-USDT-SWAP.OKX', quoteVolume24h: '2100000000' },
    ])
    expect(fake.commands.at(-1)).toEqual({ type: 'market.volumes' })
    fake.limits = 'old'
    expect(await bridge.volumes()).toMatchObject({ ok: false, kind: 'too_old' })
  })

  it('create：成交额名次按桥上的名字 volume_top 发，快照里读回', async () => {
    const { bridge, latest } = await setup()
    const volumeTop = '1:SOL-USDT-SWAP.OKX,BTC-USDT-SWAP.OKX'
    expect(await bridge.create({ ...REQUEST, volumeTop })).toMatchObject({ ok: true })
    expect(fake.commands.find((command) => (command as { type?: string }).type === 'instance.create')).toMatchObject({
      volume_top: volumeTop,
    })
    const made = () => latest().snapshot?.instances.find((item) => item.id === 'Trend-sol')
    await until(() => made() !== undefined)
    expect(made()?.ownLimits?.volumeTop).toBe(volumeTop)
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
    const result = await bridge.create({ ...REQUEST, instrument: 'BTC-USDT-SWAP.OKX', drawdownStop: '100' })
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('trend-btc') })
    expect(latest().records['Trend-sol']).toBeUndefined()
  })

  it('create：引擎不回执就按超时失败', async () => {
    const { bridge } = await setup(300)
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    expect(await bridge.create(REQUEST)).toMatchObject({ ok: false, message: expect.stringContaining('within') })
  })

  it('remove：停了的才删；删了额度一起删', async () => {
    const { bridge, latest } = await setup()
    await bridge.create({ ...REQUEST, drawdownStop: '100' })
    expect(await bridge.instance('remove', 'Trend-sol')).toMatchObject({ ok: false })
    expect(await bridge.instance('stop', 'Trend-sol')).toEqual({ ok: true })
    expect(await bridge.instance('remove', 'Trend-sol')).toEqual({ ok: true })
    expect(latest().records['Trend-sol']).toBeUndefined()
    await until(() => latest().snapshot?.instances.every((item) => item.id !== 'Trend-sol') === true)
  })

  it('create：两项上限按桥上的名字发给引擎，小数末尾的 0 去掉', async () => {
    const { bridge } = await setup()
    await bridge.create({ ...REQUEST, maxNotional: '500.50', maxPositionNotional: '2000' })
    expect(fake.commands.at(-1)).toMatchObject({
      type: 'instance.create',
      max_notional: '500.5',
      max_position_notional: '2000',
    })
  })
})

describe('启动时的回测凭据', () => {
  const LAUNCH: LaunchRecord = {
    strategyId: REQUEST.catalogId,
    instrument: REQUEST.instrument,
    symbol: 'SOLUSDT-PERP.OKX',
    params: { risk: '10', entry_period: 5 },
    changed: {},
    backtest: TEST_BACKTEST,
  }
  const RUNNING = { ...defaultInstances()[0]!, id: 'Trend-sol', symbols: [REQUEST.instrument] }
  const versionOf = (view: EngineView) =>
    view.snapshot?.instances.find((item) => item.id === 'Trend-sol')?.catalogVersion
  const has = (view: EngineView, id = 'Trend-sol') => view.snapshot?.instances.some((item) => item.id === id) === true
  /** 存档放在内存里，重开一座桥就是服务重启。 */
  const open = async (data: { saved: RecordData | null }) => {
    bridge?.close()
    bridge = createEngineBridge({
      url: fake.url,
      stopTimeoutMs: 2000,
      recordStorage: {
        load: () => ({ ok: true, data: data.saved && parseRecordData(JSON.stringify(data.saved)) }),
        save: (next) => (data.saved = next),
      },
    })
    let view: EngineView | null = null
    bridge.watch((next) => (view = next))
    const latest = () => view as EngineView | null
    return { bridge, latest, launch: () => latest()?.records['Trend-sol']?.launch }
  }

  it('记在新实例名下，不发给引擎；服务重启以后还在', async () => {
    fake = await startFakeEngine()
    const data = { saved: null }
    const first = await open(data)
    fake.push(bridgeFrame())
    await until(() => first.latest()?.snapshot != null)
    expect(await first.bridge.create({ ...REQUEST, launch: LAUNCH })).toMatchObject({ ok: true })
    expect(fake.commands.at(-1)).not.toHaveProperty('launch')
    await until(() => has(first.latest()!))
    const kept = { ...LAUNCH, version: has(first.latest()!) ? versionOf(first.latest()!) : '' }
    expect(kept.version).not.toBe('')
    expect(first.launch()).toEqual(kept)
    const again = await open(data)
    await until(() => again.latest()?.snapshot != null)
    // 服务离线时换了策略版本：记着的还是启动时那版，界面拿它比
    fake.push(bridgeFrame({ instances: [{ ...RUNNING, catalog_version: '9.9.9' }] }))
    await until(() => versionOf(again.latest()!) === '9.9.9')
    expect(again.launch()).toEqual(kept)
  })

  it('不是从回测启动的、同名重建的都是没有，不认旧的', async () => {
    fake = await startFakeEngine()
    const { bridge, latest, launch } = await open({ saved: null })
    fake.push(bridgeFrame())
    await until(() => latest()?.snapshot != null)
    await bridge.create({ ...REQUEST, launch: LAUNCH })
    await until(() => has(latest()!))
    await bridge.instance('stop', 'Trend-sol')
    await bridge.instance('remove', 'Trend-sol')
    await until(() => !has(latest()!))
    await bridge.create(REQUEST)
    await until(() => has(latest()!))
    expect(launch()).toBeNull()
  })

  it('在别处删掉、又在别处挂了个同名的：旧凭据不跟过去，回撤线照旧管着', async () => {
    fake = await startFakeEngine()
    const { bridge, latest, launch } = await open({ saved: null })
    fake.push(bridgeFrame())
    await until(() => latest()?.snapshot != null)
    await bridge.create({ ...REQUEST, launch: LAUNCH, drawdownStop: '100' })
    await until(() => has(latest()!))
    fake.push(bridgeFrame({ instances: [] }))
    await until(() => !has(latest()!))
    fake.push(bridgeFrame({ instances: [RUNNING] }))
    await until(() => has(latest()!))
    expect(launch()).toBeNull()
  })

  it('看到过它停掉，同名又跑起来就是重建的：中间没有空清单、服务重启过也不认', async () => {
    fake = await startFakeEngine()
    const data = { saved: null }
    const first = await open(data)
    fake.push(bridgeFrame())
    await until(() => first.latest()?.snapshot != null)
    await first.bridge.create({ ...REQUEST, launch: LAUNCH })
    await until(() => has(first.latest()!))
    const push = (state: string) => fake.push(bridgeFrame({ instances: [{ ...RUNNING, state }] }))
    push('stopped')
    await until(() => first.latest()?.snapshot?.instances[0]?.state === 'stopped')
    expect(first.launch()).toMatchObject(LAUNCH)
    const again = await open(data)
    push('stopped')
    await until(() => again.latest()?.snapshot?.instances[0]?.state === 'stopped')
    push('running')
    await until(() => again.latest()?.snapshot?.instances[0]?.state === 'running')
    expect(again.launch()).toBeNull()
  })

  it('暂停了改参数再恢复还是同一个实例，凭据留着', async () => {
    fake = await startFakeEngine()
    const { bridge, latest, launch } = await open({ saved: null })
    fake.push(bridgeFrame())
    await until(() => latest()?.snapshot != null)
    await bridge.create({ ...REQUEST, launch: LAUNCH })
    await until(() => has(latest()!))
    for (const [state, period] of [
      ['paused', 5],
      ['paused', 25],
      ['running', 25],
    ] as const) {
      const params = { risk: '10', entry_period: period }
      fake.push(bridgeFrame({ instances: [{ ...RUNNING, state, params }] }))
      await until(() => latest()?.snapshot?.instances[0]?.state === state)
    }
    expect(launch()).toMatchObject(LAUNCH)
  })

  it('同名但策略或品种不同：不认', async () => {
    fake = await startFakeEngine()
    const { bridge, latest, launch } = await open({ saved: null })
    fake.push(bridgeFrame())
    await until(() => latest()?.snapshot != null)
    await bridge.create({ ...REQUEST, launch: LAUNCH })
    await until(() => has(latest()!))
    fake.push(bridgeFrame({ instances: [{ ...RUNNING, symbols: ['ETH-USDT-SWAP.OKX'] }] }))
    await until(() => latest()?.snapshot?.instances[0]?.symbols[0] === 'ETH-USDT-SWAP.OKX')
    expect(launch()).toBeNull()
  })

  it('凭据坏了只丢凭据，限额照旧读得出来', () => {
    const demand = { maxNotional: '5', maxPositionNotional: null, drawdownStop: null }
    const text = JSON.stringify({
      format: 1,
      instances: {},
      demands: [{ id: 'Trend-sol', demand, proposed: {}, launch: { nope: 1 } }],
    })
    expect(parseRecordData(text)?.demands).toEqual([{ id: 'Trend-sol', demand, proposed: {}, launch: null }])
  })
})

describe('挂上以后核对限额', () => {
  const CAPPED = { ...REQUEST, maxNotional: '500', maxPositionNotional: '2000' }
  const UNSET = {
    maxConsecutiveLosses: null,
    lossPauseMinutes: null,
    maxHoldMinutes: null,
    takeProfitSteps: null,
    volumeTop: null,
  }
  const types = () => fake.commands.map((command) => (command as { type: string }).type)
  const start = async () => {
    fake = await startFakeEngine()
    bridge = createEngineBridge({ url: fake.url, stopTimeoutMs: 300 })
    const views: EngineView[] = []
    bridge.watch((view) => views.push(view))
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.snapshot != null)
    return { bridge, latest: () => views.at(-1)! }
  }

  it('快照里的限额跟要的一样（写法不同按数值比）才算成', async () => {
    const { bridge, latest } = await start()
    expect(await bridge.create({ ...CAPPED, maxNotional: '500.50' })).toMatchObject({ ok: true })
    expect(latest().snapshot?.instances.at(-1)?.ownLimits).toEqual({
      maxNotional: '500.5',
      maxPositionNotional: '2000',
      drawdownStop: null,
      ...UNSET,
    })
    expect(types()).not.toContain('instance.pause')
  })

  it('回执说好、快照里却没有：暂停它，回报引擎报的数，额度照样看着', async () => {
    const { bridge, latest } = await start()
    fake.limits = 'ignored'
    expect(await bridge.create({ ...CAPPED, drawdownStop: '100' })).toEqual({
      ok: false,
      error: 'limits_not_applied',
      id: 'Trend-sol',
      paused: true,
      applied: { maxNotional: null, maxPositionNotional: null, drawdownStop: null, ...UNSET },
      message: expect.any(String),
    })
    await until(() => latest().snapshot?.instances.at(-1)?.state === 'paused')
  })

  it('暂停也没成：paused 是 false，带原因', async () => {
    const { bridge } = await start()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    const result = bridge.create(CAPPED)
    await until(() => types().includes('instance.create'))
    fake.ack = { mode: 'fail', message: 'busy' }
    fake.send({ v: 2, type: 'ack', cmd: 'instance.create', id: 'sol', ok: true, instance: 'Trend-sol' })
    const own_limits = { max_notional: null, max_position_notional: null }
    fake.push(bridgeFrame({ instances: [{ ...defaultInstances()[0]!, id: 'Trend-sol', own_limits }] }))
    expect(await result).toMatchObject({ error: 'limits_not_applied', paused: false, message: 'busy' })
  })

  it('没等到回执：说明白是没等到，不替人猜，也不去停别的实例', async () => {
    const { bridge } = await start()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    expect(await bridge.create(CAPPED)).toEqual({ ok: false, error: 'unanswered', message: expect.any(String) })
    expect(types()).not.toContain('instance.pause')
  })

  it('超时以后同名的先不许再启动，免得晚到的回执认错人；别的名字照常', async () => {
    fake = await startFakeEngine()
    bridge = createEngineBridge({ url: fake.url, stopTimeoutMs: 300, attachTimeoutMs: 300 })
    let link: EngineView | null = null
    bridge.watch((view) => (link = view))
    fake.push(bridgeFrame())
    await until(() => link?.snapshot != null)
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    expect(await bridge.create(CAPPED)).toMatchObject({ error: 'unanswered' })
    fake.ack = { mode: 'ok' }
    const sent = () => types().filter((type) => type === 'instance.create').length
    expect(await bridge.create(CAPPED)).toMatchObject({ error: 'unanswered' })
    expect(sent()).toBe(1)
    expect(await bridge.create({ ...CAPPED, name: 'other' })).toMatchObject({ ok: true })
  })

  it('同名的上一次还没结果：第二次直接拒绝、不发给引擎，也动不了第一次的回撤线', async () => {
    const { bridge, latest } = await start()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    const refused = { ok: false, error: 'unanswered' }
    const second = () => bridge.create({ ...CAPPED, maxNotional: '900', drawdownStop: '50' })
    const first = bridge.create({ ...CAPPED, drawdownStop: '100' })
    await until(() => types().includes('instance.create'))
    expect(await second()).toMatchObject(refused)
    // 引擎说好了、快照还没报出限额：第一次仍没有结果
    fake.send({ v: 2, type: 'ack', cmd: 'instance.create', id: 'sol', ok: true, instance: 'Trend-sol' })
    await until(() => latest().records['Trend-sol'] !== undefined)
    expect(await second()).toMatchObject(refused)
    const own_limits = { max_notional: '500', max_position_notional: '2000', drawdown_stop: '100' }
    fake.push(bridgeFrame({ instances: [{ ...defaultInstances()[0]!, id: 'Trend-sol', own_limits }] }))
    expect(await first).toMatchObject({ ok: true, id: 'Trend-sol' })
    expect(types().filter((type) => type === 'instance.create')).toHaveLength(1)
    expect(types()).not.toContain('instance.pause')
  })

  it('回执超时以后才到：照样记回撤线、核对限额，限额没生效就暂停', async () => {
    fake = await startFakeEngine()
    bridge = createEngineBridge({ url: fake.url, stopTimeoutMs: 300, attachTimeoutMs: 300 })
    let view: EngineView | null = null
    bridge.watch((next) => (view = next))
    const now = () => view as EngineView | null
    fake.push(bridgeFrame())
    await until(() => now()?.snapshot != null)
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    expect(await bridge.create({ ...CAPPED, drawdownStop: '100' })).toMatchObject({ error: 'unanswered' })
    fake.ack = { mode: 'ok' }
    const own_limits = { max_notional: null, max_position_notional: null }
    fake.push(bridgeFrame({ instances: [{ ...defaultInstances()[0]!, id: 'Trend-sol', own_limits }] }))
    fake.send({ v: 2, type: 'ack', cmd: 'instance.create', id: 'sol', ok: true, instance: 'Trend-sol' })
    await until(() => now()?.records['Trend-sol'] !== undefined)
    await until(() => now()?.snapshot?.instances[0]?.state === 'paused')
  })

  it('回执没到就断线：重连后认出新实例，照样记回撤线，限额不对就暂停、不能恢复', async () => {
    const { bridge, latest } = await start()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    const result = bridge.create({ ...CAPPED, drawdownStop: '100' })
    await until(() => types().includes('instance.create'))
    // 引擎挂上了，单笔上限却是 900
    const own_limits = { max_notional: '900', max_position_notional: '2000' }
    const base = { ...defaultInstances()[0]!, catalog_id: 'trend_donchian', own_limits }
    const added = { ...base, id: 'Trend-sol', symbols: ['SOL-USDT-SWAP.OKX'] }
    fake.instances = [...defaultInstances(), added]
    fake.drop()
    expect(await result).toMatchObject({ error: 'unanswered' })
    fake.ack = { mode: 'ok' }
    await until(() => latest().snapshot?.instances.some((item) => item.id === 'Trend-sol') !== true)
    fake.push(bridgeFrame({ instances: [...defaultInstances(), added] }))
    const sol = () => latest().snapshot?.instances.find((item) => item.id === 'Trend-sol')
    await until(() => sol()?.state === 'paused')
    expect(types().filter((type) => type === 'instance.pause')).toHaveLength(1)
    expect(await bridge.instance('resume', 'Trend-sol')).toMatchObject({ error: 'limits_missing' })
  })

  it('因为限额没生效被暂停的：补上之前不能恢复', async () => {
    const { bridge, latest } = await start()
    fake.limits = 'ignored'
    expect(await bridge.create({ ...CAPPED, drawdownStop: '100' })).toMatchObject({ paused: true })
    expect(await bridge.instance('resume', 'Trend-sol')).toMatchObject({ ok: false, error: 'limits_missing' })
    expect(types()).not.toContain('instance.resume')
    await bridge.setLimits('Trend-sol', {
      values: { maxNotional: '500', maxPositionNotional: '2000', drawdownStop: '100' },
      confirmed: false,
    })
    await until(() => latest().snapshot?.instances.at(-1)?.ownLimits?.maxNotional === '500')
    expect(await bridge.instance('resume', 'Trend-sol')).toEqual({ ok: true })
  })

  it('旧引擎的实例都不带限额：不发 instance.create', async () => {
    const { bridge, latest } = await start()
    fake.limits = 'old'
    fake.push(bridgeFrame({ instances: defaultInstances().map(({ own_limits: _caps, ...item }) => item) }))
    await until(() => latest().snapshot?.instances[0]?.ownLimits === undefined)
    expect(await bridge.create(CAPPED)).toMatchObject({ ok: false, error: 'limits_unsupported' })
    expect(types()).not.toContain('instance.create')
  })

  it('旧引擎上一个实例都没有时：挂上发现没有限额，暂停', async () => {
    const { bridge, latest } = await start()
    fake.limits = 'old'
    fake.push(bridgeFrame({ instances: [] }))
    await until(() => latest().snapshot?.instances.length === 0)
    expect(await bridge.create(CAPPED)).toMatchObject({ error: 'limits_not_applied', applied: null, paused: true })
  })
})

describe('出场设置（连亏暂停、持仓超时、分批止盈）', () => {
  const EXITS = {
    ...REQUEST,
    maxNotional: '500',
    maxConsecutiveLosses: '3',
    lossPauseMinutes: '60',
    maxHoldMinutes: '240',
    takeProfitSteps: '0.05:0.5,0.1:0.5',
  }
  const types = () => fake.commands.map((command) => (command as { type: string }).type)
  const old = () =>
    bridgeFrame({
      instances: defaultInstances().map((item) => ({
        ...item,
        own_limits: { max_notional: null, max_position_notional: null, drawdown_stop: null },
      })),
    })

  it('随 instance.create 按引擎的名字发，快照读回一样才算成', async () => {
    const { bridge, latest } = await setup()
    expect(await bridge.create(EXITS)).toMatchObject({ ok: true })
    expect(fake.commands.at(-1)).toMatchObject({
      max_consecutive_losses: '3',
      loss_pause_minutes: '60',
      max_hold_minutes: '240',
      take_profit_steps: '0.05:0.5,0.1:0.5',
    })
    await until(() => latest().snapshot?.instances.at(-1)?.ownLimits?.takeProfitSteps === '0.05:0.5,0.1:0.5')
  })

  it('启动时要求的出场设置每帧都查：迟到挂上、没生效的照样暂停', async () => {
    const { bridge, latest } = await setup(100)
    fake.ack = { mode: 'silent' }
    expect(await bridge.create({ ...EXITS, takeProfitSteps: '0.05:1' })).toMatchObject({ error: 'unanswered' })
    fake.ack = { mode: 'ok' }
    const own_limits = {
      max_notional: '500',
      max_position_notional: null,
      drawdown_stop: null,
      max_consecutive_losses: '3',
      loss_pause_minutes: '30',
      max_hold_minutes: null,
      take_profit_steps: '0.05:1',
    }
    fake.push(
      bridgeFrame({
        instances: [{ ...defaultInstances()[0]!, id: 'Trend-sol', symbols: [REQUEST.instrument], own_limits }],
      }),
    )
    await until(() => types().includes('instance.pause'))
    expect(latest().records?.['Trend-sol']?.limitsMissing).toEqual([
      { field: 'lossPauseMinutes', required: '60', actual: '30' },
      { field: 'maxHoldMinutes', required: '240', actual: null },
    ])
  })

  it('启动时要求过、引擎没有的回撤线：不确认撤不掉，确认「不设」后要求消失', async () => {
    const { bridge, latest } = await setup()
    await bridge.create({ ...REQUEST, maxNotional: '500', drawdownStop: '100' })
    await until(() => latest().snapshot?.instances.some((item) => item.id === 'Trend-sol') === true)
    fake.instances.find((item) => item.id === 'Trend-sol')!.own_limits!.drawdown_stop = null
    fake.push(bridgeFrame({ instances: fake.instances }))
    await until(() => latest().records?.['Trend-sol']?.limitsMissing !== undefined)
    const values = { drawdownStop: null }
    expect(await bridge.setLimits('Trend-sol', { values, confirmed: false })).toMatchObject({
      ok: false,
      loosens: ['drawdownStop'],
    })
    expect(latest().records?.['Trend-sol']?.limitsMissing).toHaveLength(1)
    expect(await bridge.setLimits('Trend-sol', { values, confirmed: true })).toMatchObject({ ok: true })
    await until(() => latest().records?.['Trend-sol']?.limitsMissing === undefined)
  })

  it('快照里的出场实时状态读得出来', async () => {
    const { latest } = await setup()
    fake.push(
      bridgeFrame({
        instances: [
          {
            ...defaultInstances()[0]!,
            consecutive_losses: 2,
            take_profit_supported: false,
            holdings: [{ instrument_id: 'BTC-USDT-SWAP.OKX', max_hold_until: null, take_profit_done: 0 }],
          },
        ],
      }),
    )
    await until(() => latest().snapshot?.instances[0]?.consecutiveLosses === 2)
    expect(latest().snapshot?.instances[0]).toMatchObject({
      takeProfitSupported: false,
      holdings: [{ instrumentId: 'BTC-USDT-SWAP.OKX', maxHoldUntil: null, takeProfitDone: 0 }],
    })
  })

  it('场上实例不带这几个键的是旧引擎：不发启动指令，点名不支持哪几项', async () => {
    const { bridge, latest } = await setup()
    fake.limits = 'old'
    fake.push(old())
    await until(() => latest().snapshot?.instances[0]?.ownLimits?.maxHoldMinutes === undefined)
    expect(await bridge.create(EXITS)).toMatchObject({
      ok: false,
      error: 'limits_unsupported',
      missing: ['maxConsecutiveLosses', 'lossPauseMinutes', 'maxHoldMinutes', 'takeProfitSteps'],
    })
    expect(types()).not.toContain('instance.create')
  })

  it('引擎回执说好、却没记下：暂停它，点名没记下的项', async () => {
    const { bridge } = await setup()
    fake.limits = 'ignored'
    fake.push(bridgeFrame({ instances: [] }))
    expect(await bridge.create({ ...REQUEST, maxHoldMinutes: '240' })).toMatchObject({
      error: 'limits_not_applied',
      missing: ['maxHoldMinutes'],
      paused: true,
    })
  })

  it('改设置：null 是撤掉，放宽带回 loosens，确认带现值；待生效的文字值读得出来', async () => {
    const { bridge, latest } = await setup()
    await bridge.create(EXITS)
    const id = 'Trend-sol'
    await until(() => latest().snapshot?.instances.some((item) => item.id === id) === true)
    const values = { maxConsecutiveLosses: null, lossPauseMinutes: null }
    expect(await bridge.setLimits(id, { values, confirmed: false })).toMatchObject({
      ok: false,
      loosens: ['maxConsecutiveLosses', 'lossPauseMinutes'],
    })
    const expected = { maxConsecutiveLosses: '3', lossPauseMinutes: '60' }
    expect(await bridge.setLimits(id, { values, confirmed: true, expected })).toMatchObject({ ok: true })
    expect(fake.commands.at(-1)).toMatchObject({
      type: 'instance.limits',
      values: { max_consecutive_losses: null, loss_pause_minutes: null },
      expected: { max_consecutive_losses: '3', loss_pause_minutes: '60' },
    })
    const at = '2026-12-28T00:00:00+00:00'
    fake.push(
      bridgeFrame({
        instances: [
          {
            ...defaultInstances()[0]!,
            limits_pending: { take_profit_steps: { value: '0.05:1', confirmable_at: at, expires_at: at } },
          },
        ],
      }),
    )
    await until(() => latest().snapshot?.instances[0]?.limitsPending?.[0]?.value === '0.05:1')
  })
})

describe('状态不认识的实例', () => {
  it('当成可能还在跑：锁交易时一样叫它暂停', async () => {
    const { bridge, latest } = await setup()
    const [first, second] = defaultInstances()
    fake.push(bridgeFrame({ instances: [{ ...first, state: 'cooling' }, second] }))
    await until(() => latest().snapshot?.instances[0]?.state === 'unknown')
    expect(latest().snapshot?.instances[0]?.stateRaw).toBe('cooling')
    await bridge.tradeLocked()
    expect(fake.commands).toContainEqual(expect.objectContaining({ type: 'instance.pause', id: 'trend-btc' }))
  })
})

describe('启动预估与实例上限', () => {
  const sent = () => fake.commands.at(-1) as { type: string; id?: string }
  const asked = async (type: string) => until(() => sent()?.type === type)

  it('preview：按 id 对回答，数照引擎的给；ok=false 原样带引擎的话', async () => {
    const { bridge } = await setup()
    fake.ack = { mode: 'silent' }
    const first = bridge.preview({ ...REQUEST, maxNotional: '100' })
    await asked('preview')
    expect(sent()).toEqual({
      type: 'preview',
      id: expect.any(String),
      catalog_id: 'trend_donchian',
      instrument: 'SOL-USDT-SWAP.OKX',
      params: REQUEST.params,
      max_notional: '100',
    })
    fake.send({
      v: 2,
      type: 'preview',
      id: sent().id,
      ok: true,
      currency: 'USDT',
      equity: '10000',
      price: '150',
      estimate: {
        quantity: '2',
        notional: '300',
        equity_pct: '3',
        margin_upper_bound: '300',
        has_stop: true,
        stop_price: '140',
        stop_distance: '10',
        max_loss: '20',
        exceeds_max_notional: true,
        no_order_reason: null,
      },
      suggested: {
        max_notional: '1000',
        max_position_notional: '3000',
        max_position_quantity: '20',
        drawdown_stop: '1500',
        min_equity: null,
      },
    })
    await expect(first).resolves.toMatchObject({
      ok: true,
      preview: {
        currency: 'USDT',
        estimate: { marginUpperBound: '300', maxLoss: '20', exceedsMaxNotional: true, noOrderReason: null },
        suggested: { maxNotional: '1000', maxPositionNotional: '3000' },
      },
    })

    const second = bridge.preview(REQUEST)
    await until(() => sent().type === 'preview' && sent().id !== undefined && fake.commands.length > 1)
    fake.send({ v: 2, type: 'preview', id: sent().id, ok: false, message: '这个策略暂不支持预估' })
    await expect(second).resolves.toEqual({ ok: false, message: '这个策略暂不支持预估', kind: 'no_estimate' })
  })

  it('没写是哪一次的预估不能当答案用：几次都算失败', async () => {
    const { bridge } = await setup()
    fake.ack = { mode: 'silent' }
    const both = [bridge.preview({ ...REQUEST, maxNotional: '100' }), bridge.preview({ ...REQUEST, maxNotional: '10' })]
    await until(() => fake.commands.filter((item) => (item as { type: string }).type === 'preview').length === 2)
    fake.send({ v: 2, type: 'preview', id: null, ok: true })
    expect((await Promise.all(both)).map((item) => item.ok)).toEqual([false, false])
    // 失败的也一样：「这个策略没有预估」是可以启动的答复，认不出是哪次就不能算
    const last = bridge.preview(REQUEST)
    await until(() => fake.commands.filter((item) => (item as { type: string }).type === 'preview').length === 3)
    fake.send({ v: 2, type: 'preview', id: null, ok: false, message: '这个策略暂不支持预估' })
    expect(await last).toEqual({ ok: false, message: '这个策略暂不支持预估' })
  })

  it('不认识 preview 的旧引擎回 error，预估拿这条原因', async () => {
    const { bridge } = await setup()
    fake.ack = { mode: 'silent' }
    const result = bridge.preview(REQUEST)
    await asked('preview')
    fake.send({ v: 2, type: 'error', message: "不认识的指令: 'preview'" })
    await expect(result).resolves.toEqual({
      ok: false,
      message: "不认识的指令: 'preview'",
      kind: 'too_old',
    })
  })

  it('instance.limits：没确认的放宽带回 loosens；确认带 expected；待生效时带回引擎的话', async () => {
    const { bridge } = await setup()
    fake.ack = { mode: 'silent' }
    const ack = (cmd: string, body: object) => fake.send({ v: 2, type: 'ack', cmd, id: 'trend-btc', ...body })

    const refused = bridge.setLimits('trend-btc', { values: { maxNotional: '2000' }, confirmed: false })
    await asked('instance.limits')
    expect(sent()).toEqual({
      type: 'instance.limits',
      id: 'trend-btc',
      values: { max_notional: '2000' },
      confirmed: false,
    })
    ack('instance.limits', { ok: false, message: '放宽要确认: max_notional', loosens: ['max_notional'] })
    await expect(refused).resolves.toEqual({
      ok: false,
      message: '放宽要确认: max_notional',
      loosens: ['maxNotional'],
    })

    const pending = bridge.setLimits('trend-btc', {
      values: { maxNotional: '2000' },
      confirmed: true,
      expected: { maxNotional: '1000' },
    })
    await until(() => (sent() as { confirmed?: boolean }).confirmed === true)
    expect(sent()).toMatchObject({ expected: { max_notional: '1000' } })
    ack('instance.limits', { ok: true, message: '要到明天以后再确认一次才生效' })
    await expect(pending).resolves.toEqual({ ok: true, message: '要到明天以后再确认一次才生效' })

    const confirm = bridge.confirmLimits('trend-btc', ['maxPositionNotional'], { maxPositionNotional: '5000' })
    await asked('instance.limits.confirm')
    expect(sent()).toEqual({
      type: 'instance.limits.confirm',
      id: 'trend-btc',
      fields: ['max_position_notional'],
      expected: { max_position_notional: '5000' },
    })
    ack('instance.limits.confirm', { ok: true })
    await expect(confirm).resolves.toEqual({ ok: true })

    const cancel = bridge.cancelLimits('trend-btc', ['maxNotional'])
    await asked('instance.limits.cancel')
    expect(sent()).toEqual({ type: 'instance.limits.cancel', id: 'trend-btc', fields: ['max_notional'] })
    ack('instance.limits.cancel', { ok: false, message: '没有在等生效的放宽' })
    await expect(cancel).resolves.toEqual({ ok: false, message: '没有在等生效的放宽' })
  })
})
