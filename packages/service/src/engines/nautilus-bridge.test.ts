// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { WebSocket } from 'ws'
import { ENGINE_STALE_MS, engineFresh, type EngineView } from '@katanaview/market/wire/engine'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { until } from '../dev/binance-test-support.ts'
import { createEngineBridge, engineUrlFromEnv, type EngineBridge } from './nautilus-bridge.ts'

// 对着假引擎桥（真的本机 WebSocket，协议照 k-atana engine_node v2）验证：转快照、断线重连、停止回执。

let fake: FakeEngine
let bridge: EngineBridge | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  await fake.close()
})

async function setup(stopTimeoutMs = 2000, now = Date.now) {
  fake = await startFakeEngine()
  bridge = createEngineBridge({ url: fake.url, stopTimeoutMs, now })
  const views: EngineView[] = []
  bridge.watch((view) => views.push(view))
  return views
}

describe('引擎桥的客户端', () => {
  it('收到的快照校验后换成驼峰转给订阅者', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.some((view) => view.snapshot !== null))
    const view = views.at(-1)!
    expect(view.link).toBe('connected')
    expect(view.snapshot?.engine.exec).toBe('replay')
    expect(view.snapshot?.strategies[0]).toMatchObject({ planId: 'demo', stopPrice: '68931', side: 'long' })
    expect(view.snapshot?.orders[1]).toMatchObject({ role: 'stop', orderType: 'STOP_MARKET', triggerPrice: '68931' })
    expect(view.snapshot?.positions[0]).toMatchObject({ positionSide: 'LONG', avgPxOpen: '67221' })
    expect(view.receivedAt).toBeTypeOf('number')
    // 假引擎跟将来的真引擎一样带干预记录（还没有就是空数组），跟「引擎没带」（null）分得开。
    expect(view.snapshot?.interventions).toEqual([])
  })

  it('引擎不带干预记录时是 null（界面写「引擎未提供」），不当成「没有」', async () => {
    const views = await setup()
    fake.push(bridgeFrame({ interventions: undefined }))
    await until(() => views.some((view) => view.snapshot !== null))
    expect(views.at(-1)?.snapshot?.interventions).toBeNull()
  })

  it('形状不对的帧不覆盖上一帧，写明原因', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.some((view) => view.snapshot !== null))
    fake.push({ v: 2, type: 'snapshot' })
    await until(() => views.at(-1)?.message !== undefined)
    expect(views.at(-1)?.snapshot?.strategies[0]?.planId).toBe('demo')
    expect(views.at(-1)?.message).toContain('wrong shape')
  })

  it('桥断了标成正在重连、保留最后一帧，桥回来自己接上', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.link === 'connected' && views.at(-1)?.snapshot !== null)
    fake.drop()
    await until(() => views.at(-1)?.link === 'connecting')
    expect(views.at(-1)?.snapshot).not.toBeNull()
    await until(() => views.at(-1)?.link === 'connected', '桥回来以后没接上', 8000)
  })

  it('同址重连只认新连接首帧，上一帧即使仅过去 1 ms 也不能恢复运行数（#3162）', async () => {
    let now = 1_790_000_000_000
    const listeners = vi.spyOn(WebSocket.prototype, 'on')
    const views = await setup(undefined, () => now)
    const previous = listeners.mock.contexts.find(
      (ws): ws is WebSocket => ws instanceof WebSocket && ws.url === new URL(fake.url).href,
    )!
    listeners.mockRestore()
    const current = () => views.at(-1)!
    await until(() => current().link === 'connected')
    // send 不像 push 那样在重连时自动重放，首帧时刻由测试控制。
    fake.send(bridgeFrame())
    await until(() => current().snapshot !== null)
    const old = current()
    expect(engineFresh(old, now)).toBe(true)
    expect(old.snapshot?.instances[0]?.state).toBe('running')
    now += 1
    fake.drop()
    await until(() => current().link === 'connecting')
    expect(current().snapshot).toBe(old.snapshot)
    expect(current().message).toBeTruthy()
    expect(engineFresh(current(), now)).toBe(false)
    await until(() => current().link === 'connected')
    expect(engineFresh(current(), now)).toBe(false)
    expect(current()).toMatchObject({ url: old.url, snapshot: null, receivedAt: null })

    // 旧套接字已断开，直接向它的接收回调投递排队的迟到帧。
    const late = () => previous.emit('message', Buffer.from(JSON.stringify(bridgeFrame())), false)
    const waiting = current()
    expect(late()).toBe(true)
    expect(current()).toBe(waiting)
    fake.send({ v: 2, type: 'snapshot' })
    await until(() => !!current().message)
    expect(engineFresh(current(), now)).toBe(false)
    fake.send(bridgeFrame({ instances: [] }))
    await until(() => current().receivedAt === now)
    const first = current()
    expect(first.snapshot?.instances).toEqual([])
    expect(first.message).toBeUndefined()
    expect(late()).toBe(true)
    expect(current()).toBe(first)
    expect(engineFresh(first, now + ENGINE_STALE_MS)).toBe(true)
    now += ENGINE_STALE_MS + 1
    expect(engineFresh(first, now)).toBe(false)
    fake.send(bridgeFrame())
    await until(() => current().receivedAt === now)
    expect(engineFresh(current(), now)).toBe(true)
    expect(current().snapshot?.instances[0]?.state).toBe('running')
    expect(fake.commands).toEqual([])
  })

  it('停止：发 stop，带回桥的回执', async () => {
    const views = await setup()
    await until(() => views.at(-1)?.link === 'connected')
    await expect(bridge!.stop()).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([{ type: 'stop' }])

    fake.ack = { mode: 'fail', message: '节点没响应' }
    await expect(bridge!.stop()).resolves.toEqual({ ok: false, message: '节点没响应' })
  })

  it('停止原因去掉首尾空白后照 k-atana 桥的格式带上；空的、全是空白的不带 reason 键', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.snapshot !== null && views.at(-1)?.link === 'connected')
    await expect(bridge!.stop('  核对仓位 ')).resolves.toEqual({ ok: true })
    await expect(bridge!.stop('   ')).resolves.toEqual({ ok: true })
    await expect(bridge!.stop('')).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([{ type: 'stop', reason: '核对仓位' }, { type: 'stop' }, { type: 'stop' }])
    // 假引擎照真引擎记干预，随下一帧发来；桥换成驼峰。
    await until(() => (views.at(-1)?.snapshot?.interventions?.length ?? 0) === 3)
    expect(
      views.at(-1)?.snapshot?.interventions?.map(({ action, source, reason }) => ({ action, source, reason })),
    ).toEqual([
      { action: 'stop', source: 'panel', reason: '核对仓位' },
      { action: 'stop', source: 'panel', reason: 'panel stop (未填)' },
      { action: 'stop', source: 'panel', reason: 'panel stop (未填)' },
    ])
    expect(views.at(-1)?.snapshot?.interventions?.[0]?.recordedAt).toBeTypeOf('number')
  })

  it('停止：桥不回执就超时失败，桥不在就直接失败', async () => {
    const views = await setup(200)
    await until(() => views.at(-1)?.link === 'connected')
    fake.ack = { mode: 'silent' }
    const silent = await bridge!.stop()
    expect(silent.ok).toBe(false)
    await fake.close()
    await until(() => views.at(-1)?.link === 'connecting')
    const gone = await bridge!.stop()
    expect(gone).toEqual({ ok: false, message: 'not connected to the engine; the stop was not sent' })
    fake = await startFakeEngine() // afterEach 要关一个
  })

  it('快照带实例，换成驼峰；策略库条目带参数 schema', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.some((view) => view.snapshot !== null))
    const snapshot = views.at(-1)!.snapshot!
    expect(snapshot.instances.map((item) => [item.id, item.catalogId, item.state])).toEqual([
      ['trend-btc', 'trend_donchian', 'running'],
      ['trend-eth', 'trend_donchian', 'paused'],
    ])
    expect(snapshot.catalog[0]?.paramsSchema.properties.entry_period).toMatchObject({ type: 'integer', maximum: 200 })
  })

  it('实例指令：转发 instance.<指令>，原因去空白，带回按 id 对上的回执，状态随下一帧变', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.snapshot !== null && views.at(-1)?.link === 'connected')
    await expect(bridge!.instance('pause', 'trend-btc', ' 核对 ')).resolves.toEqual({ ok: true })
    await expect(bridge!.instance('resume', 'trend-btc')).resolves.toEqual({ ok: true })
    await expect(bridge!.instance('stop_entries', 'trend-btc')).resolves.toEqual({ ok: true })
    await expect(bridge!.instance('stop', 'trend-btc', '  ')).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([
      { type: 'instance.pause', id: 'trend-btc', reason: '核对' },
      { type: 'instance.resume', id: 'trend-btc' },
      { type: 'instance.stop_entries', id: 'trend-btc' },
      { type: 'instance.stop', id: 'trend-btc' },
    ])
    await until(() => views.at(-1)?.snapshot?.instances[0]?.state === 'stopped')
    // 非法迁移：引擎回失败，原因带回
    const illegal = await bridge!.instance('pause', 'trend-btc')
    expect(illegal).toMatchObject({ ok: false, message: expect.stringContaining('stopped') })
  })

  it('认领仓位：positions 原样发给引擎，引擎拒了原话带回、状态不变', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.snapshot !== null && views.at(-1)?.link === 'connected')
    const positions = [{ instrumentId: 'BTC-USDT-SWAP.OKX', quantity: '-0.50' }]
    const sent = [{ instrument_id: 'BTC-USDT-SWAP.OKX', quantity: '-0.50' }]
    for (const command of ['adopt_position', 'leave_position'] as const) {
      await expect(bridge!.claim(command, 'trend-btc', positions)).resolves.toEqual({
        ok: false,
        message: '实例 trend-btc 没有待认领的仓位',
      })
    }
    expect(fake.commands).toEqual([
      { type: 'instance.adopt_position', id: 'trend-btc', positions: sent },
      { type: 'instance.leave_position', id: 'trend-btc', positions: sent },
    ])
    expect(views.at(-1)?.snapshot?.instances[0]?.state).toBe('running')
  })

  it.each(['close_stop', 'pause'] as const)('%s 丢回执后手动重试，同键在途不重发', async (command) => {
    const views = await setup(200)
    const id = 'trend-btc'
    const current = () => views.at(-1)?.snapshot?.instances[0]
    fake.instances[0]!.own_positions = [{ instrument_id: 'BTC-USDT-SWAP.OKX', side: 'LONG', quantity: '4' }]
    fake.closeDelayMs = 0
    fake.closeOutcome[id] = 'unfinished'
    fake.push(bridgeFrame({ instances: fake.instances }))
    await until(() => !!current())
    fake.ack.dropInstanceAck = true
    const send = () => bridge!.instance(command, id)
    views.length = 0
    const first = send()
    await expect(send()).resolves.toMatchObject({ ok: false, unanswered: true })
    await expect(first).resolves.toMatchObject({ ok: false, unanswered: true })
    expect(fake.commands).toEqual([{ type: `instance.${command}`, id }])
    fake.ack.dropInstanceAck = false
    await until(() => views.some((v) => v.link === 'connecting') && views.at(-1)?.link === 'connected')
    await until(() => (command === 'pause' ? current()?.state === 'paused' : current()?.closeUnfinished === true))
    if (command === 'pause') {
      expect(await bridge!.instance('resume', id)).toEqual({ ok: true })
      await until(() => current()?.state === 'running')
    } else {
      expect(current()?.ownPositions?.[0]?.quantity).toBe('2')
      fake.closeOutcome[id] = 'closed'
    }
    expect(await send()).toMatchObject({ ok: true })
    await until(() => current()?.state === (command === 'pause' ? 'paused' : 'stopped'))
  })

  it('不同实例或不同指令可同时在途，各自只收自己的回执', async () => {
    const views = await setup()
    await until(() => views.at(-1)?.link === 'connected')
    fake.ack = { mode: 'silent' }
    const a = bridge!.instance('pause', 'a')
    const b = bridge!.instance('pause', 'b')
    const stop = bridge!.instance('stop', 'a')
    await until(() => fake.commands.length === 3)
    fake.send({ v: 2, type: 'ack', cmd: 'instance.stop', id: 'a', ok: true })
    fake.send({ v: 2, type: 'ack', cmd: 'instance.pause', id: 'b', ok: true })
    fake.send({ v: 2, type: 'ack', cmd: 'instance.pause', id: 'a', ok: false, message: 'declined' })
    expect(await Promise.all([a, b, stop])).toEqual([{ ok: false, message: 'declined' }, { ok: true }, { ok: true }])
  })

  it('实例指令：桥不回执就超时，桥不在就直接失败', async () => {
    const views = await setup(200)
    await until(() => views.at(-1)?.link === 'connected')
    fake.ack = { mode: 'silent' }
    const silent = await bridge!.instance('pause', 'trend-btc')
    expect(silent).toMatchObject({ ok: false, message: expect.stringContaining('acknowledgement') })
    await fake.close()
    await until(() => views.at(-1)?.link === 'connecting')
    await expect(bridge!.instance('pause', 'trend-btc')).resolves.toEqual({
      ok: false,
      message: 'not connected to the engine; the pause was not sent',
    })
    fake = await startFakeEngine()
  })

  it('setParams：实例不在 paused 就拒收，且没有转发给引擎', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.snapshot !== null && views.at(-1)?.link === 'connected')
    const refused = await bridge!.setParams('trend-btc', { entry_period: 30 })
    expect(refused).toMatchObject({ ok: false, error: 'not_paused' })
    expect(await bridge!.setParams('nope', {})).toMatchObject({ error: 'not_paused' })
    expect(fake.commands).toEqual([])
  })

  it('setParams：参数不合 schema 就拒收，没有转发；合法才转发并改参数', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.snapshot !== null && views.at(-1)?.link === 'connected')
    expect(await bridge!.setParams('trend-eth', { entry_period: 9999 })).toEqual({
      ok: false,
      error: 'invalid_params',
      message: 'entry_period: must be <= 200',
    })
    expect(await bridge!.setParams('trend-eth', { leverage: 3 })).toMatchObject({ error: 'invalid_params' })
    expect(fake.commands).toEqual([])
    await expect(bridge!.setParams('trend-eth', { entry_period: 30 })).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([{ type: 'instance.set_params', id: 'trend-eth', params: { entry_period: 30 } }])
    await until(() => views.at(-1)?.snapshot?.instances[1]?.params.entry_period === 30)
  })

  // 还没升级的真引擎（k-atana#1233 之前）说 v1：帧不读，但停止一定发得出去、回执一定收得到（交易锁靠它）。
  it('v1 的引擎：明说协议不匹配，不读帧也不当成通用错误', async () => {
    const views = await setup()
    fake.protocol = 1
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.protocolMismatch !== undefined)
    const view = views.at(-1)!
    expect(view.protocolMismatch).toEqual({ engine: 1, required: 2 })
    expect(view.message).toBe('the engine speaks bridge protocol v1; v2 is required, upgrade the engine')
    expect(view.snapshot).toBeNull()
    // 升级后的帧一到，不匹配的标记就清掉
    fake.protocol = 2
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.snapshot !== null)
    expect(views.at(-1)?.protocolMismatch).toBeUndefined()
  })

  // 「功能不在就会失败」：把 nautilus-bridge.ts 里版本不对时的 snapshot: null 去掉，这条立刻红（还留着上一份 v2 的实例）。
  it('会话中途引擎退回 v1：上一份 v2 快照（带实例）清掉，只标协议不匹配（#1485）', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => (views.at(-1)?.snapshot?.instances.length ?? 0) > 0)
    fake.protocol = 1
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.protocolMismatch !== undefined)
    const view = views.at(-1)!
    expect(view.snapshot).toBeNull()
    expect(view.protocolMismatch).toEqual({ engine: 1, required: 2 })
    expect(view.link).toBe('connected')
  })

  it('v1 的引擎掉线后，不再标版本不匹配（界面回到「引擎没在运行」）', async () => {
    const views = await setup()
    fake.protocol = 1
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.protocolMismatch !== undefined)
    fake.drop()
    await until(() => views.at(-1)?.link === 'connecting')
    expect(views.at(-1)?.protocolMismatch).toBeUndefined()
  })

  it('v1 的引擎：停止照样发出去并收到回执；没有回执照样写明失败（锁的牌子靠这个）', async () => {
    const views = await setup(200)
    fake.protocol = 1
    fake.push(bridgeFrame())
    await until(() => views.at(-1)?.protocolMismatch !== undefined)
    await expect(bridge!.stop('交易锁')).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([{ type: 'stop', reason: '交易锁' }])
    fake.ack = { mode: 'fail', message: '节点没响应' }
    await expect(bridge!.stop()).resolves.toEqual({ ok: false, message: '节点没响应' })
    fake.ack = { mode: 'silent' }
    const silent = await bridge!.stop()
    expect(silent).toMatchObject({ ok: false, message: expect.stringContaining('acknowledgement') })
  })

  it('只连本机；环境变量能改地址或关掉', () => {
    expect(() => createEngineBridge({ url: 'ws://10.0.0.2:47710' })).toThrow('只连本机')
    expect(engineUrlFromEnv({})).toBe('ws://127.0.0.1:47710')
    expect(engineUrlFromEnv({ KATANA_ENGINE_URL: 'ws://127.0.0.1:5000' })).toBe('ws://127.0.0.1:5000')
    expect(engineUrlFromEnv({ KATANA_ENGINE_URL: 'off' })).toBeNull()
  })
})

describe('解锁 (lock.release)', () => {
  const halt = {
    lock: 'halt',
    id: null,
    why: '面板停止',
    effect: '清掉停止记号',
    since: null,
    token: 't1',
    releasable: true,
  }
  const drawdown = { ...halt, lock: 'drawdown', id: 'trend-btc', token: 't2' }

  async function locked() {
    const views = await setup()
    const frame = bridgeFrame()
    fake.push({ ...frame, engine: { ...(frame.engine as object), locks: [halt, drawdown] } })
    await until(() => views.at(-1)?.snapshot?.engine.locks?.length === 2)
    return views
  }

  it('带人看到的 token；引擎级的锁不带 id；回执没有 id 也对得上', async () => {
    const views = await locked()
    expect(await bridge!.release({ lock: 'halt', id: null, token: 't1' })).toEqual({ ok: true })
    expect(await bridge!.release({ lock: 'drawdown', id: 'trend-btc', token: 't2', reason: ' 核对过 ' })).toEqual({
      ok: true,
    })
    expect(fake.commands).toEqual([
      { type: 'lock.release', lock: 'halt', token: 't1' },
      { type: 'lock.release', lock: 'drawdown', id: 'trend-btc', token: 't2', reason: '核对过' },
    ])
    await until(() => views.at(-1)?.snapshot?.engine.locks?.length === 0)
  })

  it('引擎拒绝的原话带回；一次只等一条', async () => {
    await locked()
    expect(await bridge!.release({ lock: 'halt', id: null, token: 'old' })).toEqual({
      ok: false,
      message: '锁的状态变了, 看最新的再确认',
    })
    const [first, second] = await Promise.all([
      bridge!.release({ lock: 'halt', id: null, token: 't1' }),
      bridge!.release({ lock: 'drawdown', id: 'trend-btc', token: 't2' }),
    ])
    expect(first).toEqual({ ok: true })
    expect(second).toMatchObject({ ok: false })
    expect(fake.commands).toHaveLength(2)
  })

  it('交易锁锁着时服务拒，不发给引擎', async () => {
    await locked()
    bridge!.attachOrders?.({ locked: () => true, gated: () => false, watch: () => () => {} } as never)
    expect(await bridge!.release({ lock: 'halt', id: null, token: 't1' })).toMatchObject({
      ok: false,
      error: 'trading_locked',
    })
    expect(fake.commands).toEqual([])
  })
})

describe('引擎桥换地址（#3324）', () => {
  it('跟到另一台引擎，上一台的末帧不留；null 回到配的地址；不认外机地址', async () => {
    const views = await setup()
    fake.push(bridgeFrame())
    await until(() => views.some((view) => view.snapshot !== null))
    const other = await startFakeEngine()
    const movable = bridge as ReturnType<typeof createEngineBridge>
    try {
      movable.moveTo(other.url)
      await until(() => views.at(-1)?.link === 'connected' && views.at(-1)?.url === other.url, '没跟过去', 8000)
      expect(views.at(-1)?.snapshot).toBeNull()
      movable.moveTo(null)
      await until(() => views.at(-1)?.link === 'connected' && views.at(-1)?.url === fake.url, '没回来', 8000)
      expect(() => movable.moveTo('ws://example.com:47710')).toThrow()
    } finally {
      movable.close()
      await other.close()
    }
  })
})
