// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineView } from '@katanaview/market/wire'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { until } from '../dev/binance-test-support.ts'
import { createEngineBridge, engineUrlFromEnv, type EngineBridge } from './nautilus-bridge.ts'

// 对着假引擎桥（真的本机 WebSocket，协议照 k-atana engine_node v1）验证：转快照、断线重连、停止回执。

let fake: FakeEngine
let bridge: EngineBridge | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  await fake.close()
})

async function setup(stopTimeoutMs = 2000) {
  fake = await startFakeEngine()
  bridge = createEngineBridge({ url: fake.url, stopTimeoutMs })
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

  it('停止：发 stop，带回桥的回执', async () => {
    const views = await setup()
    await until(() => views.at(-1)?.link === 'connected')
    await expect(bridge!.stop()).resolves.toEqual({ ok: true })
    expect(fake.commands).toEqual([{ type: 'stop' }])

    fake.ack = { mode: 'fail', message: '节点没响应' }
    await expect(bridge!.stop()).resolves.toEqual({ ok: false, message: '节点没响应' })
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

  it('只连本机；环境变量能改地址或关掉', () => {
    expect(() => createEngineBridge({ url: 'ws://10.0.0.2:47710' })).toThrow('只连本机')
    expect(engineUrlFromEnv({})).toBe('ws://127.0.0.1:47710')
    expect(engineUrlFromEnv({ KATANA_ENGINE_URL: 'ws://127.0.0.1:5000' })).toBe('ws://127.0.0.1:5000')
    expect(engineUrlFromEnv({ KATANA_ENGINE_URL: 'off' })).toBeNull()
  })
})
