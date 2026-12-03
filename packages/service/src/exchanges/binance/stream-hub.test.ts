// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { createStreamHub, type StreamHub, type StreamListener } from './stream-hub.ts'
import { FAST, until, wait } from '../../dev/binance-test-support.ts'
import { createFakeBinance } from '../../dev/fake-binance.ts'

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})

async function hub(idleMs: number = FAST.idleMs): Promise<StreamHub> {
  fake = await createFakeBinance()
  return createStreamHub({
    base: fake.endpoints.spot.ws,
    backoff: FAST.backoff,
    idleMs,
    stableMs: FAST.stableMs,
    syncMs: FAST.syncMs,
  })
}
function listener() {
  const events: string[] = []
  const messages: unknown[] = []
  const on: StreamListener = {
    message: (data) => messages.push(data),
    up: (reconnected) => events.push(reconnected ? 'up:reconnected' : 'up'),
    down: (reason) => events.push(`down:${textOf(reason)}`),
  }
  return { on, events, messages }
}

describe('组合流连接', () => {
  it('第一个订阅者触发连接，URL 里带流名；消息按流名分发，拆掉 stream 包装', async () => {
    const shared = await hub()
    const a = listener()
    const b = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    shared.subscribe('btcusdt@depth@100ms', b.on)
    await until(() => fake.sockets('spot').length >= 1 && a.events.length + b.events.length >= 2)
    expect(fake.history('spot')).toHaveLength(1)
    const conn = fake.sockets('spot')[0]
    expect(a.events).toEqual(['up'])
    conn.push('btcusdt@aggTrade', { n: 1 })
    conn.push('btcusdt@depth@100ms', { n: 2 })
    await until(() => a.messages.length === 1 && b.messages.length === 1)
    expect(a.messages).toEqual([{ n: 1 }])
    expect(b.messages).toEqual([{ n: 2 }])
  })

  it('连着的时候加流 / 去流：用 SUBSCRIBE / UNSUBSCRIBE 在线改，不重连；加上的流确认后才算 up', async () => {
    const shared = await hub()
    const a = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    await until(() => a.events.length === 1)
    const late = listener()
    const stopLate = shared.subscribe('ethusdt@aggTrade', late.on)
    await until(() => late.events.length === 1)
    const conn = fake.sockets('spot')[0]
    expect(conn.controls.map((message) => message.method)).toEqual(['SUBSCRIBE'])
    expect(conn.controls[0].params).toEqual(['ethusdt@aggTrade'])
    expect(fake.history('spot')).toHaveLength(1)
    stopLate()
    await until(() => conn.controls.some((message) => message.method === 'UNSUBSCRIBE'))
    expect([...conn.streams]).toEqual(['btcusdt@aggTrade'])
  })

  it('退订的确认还没到，又订了同名流：确认到了以后重新 SUBSCRIBE，流不会永久停收', async () => {
    const shared = await hub()
    const keep = listener()
    shared.subscribe('btcusdt@aggTrade', keep.on)
    const first = listener()
    const stopFirst = shared.subscribe('ethusdt@aggTrade', first.on)
    await until(() => first.events.length >= 1)
    const conn = fake.sockets('spot')[0]
    fake.delayAcks(150)
    stopFirst()
    await until(() => conn.controls.some((message) => message.method === 'UNSUBSCRIBE'))
    const again = listener()
    shared.subscribe('ethusdt@aggTrade', again.on) // 退订确认还在路上
    await until(() => conn.streams.has('ethusdt@aggTrade'), '没有重新订阅')
    await until(() => again.events.length >= 2)
    conn.push('ethusdt@aggTrade', { n: 7 })
    await until(() => again.messages.length === 1)
  })

  it('同一个流的多个订阅者共用，最后一个走了才退订；所有流都没人订了就关连接', async () => {
    const shared = await hub()
    const a = listener()
    const b = listener()
    const stopA = shared.subscribe('btcusdt@aggTrade', a.on)
    const stopB = shared.subscribe('btcusdt@aggTrade', b.on)
    await until(() => a.events.length === 1 && b.events.length >= 1)
    stopA()
    await wait(60)
    expect(fake.sockets('spot')).toHaveLength(1)
    expect(fake.sockets('spot')[0].controls).toHaveLength(0)
    stopB()
    await until(() => fake.sockets('spot').length === 0)
  })

  it('断线重连：重新订上原来的流，通知订阅者「这是重连」；断开时通知原因', async () => {
    const shared = await hub()
    const a = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    await until(() => a.events.length === 1)
    fake.dropAll()
    await until(() => a.events.includes('up:reconnected'))
    expect(a.events[1]).toMatch(/^down:币安行情连接断开/)
    expect(fake.history('spot')).toHaveLength(2)
    expect(fake.sockets('spot')[0].streams.has('btcusdt@aggTrade')).toBe(true)
  })

  it('连接级的重连通知：第一次连上不通知，断了又连上通知一次（仓库回补据此补断开期间的历史）', async () => {
    fake = await createFakeBinance()
    let reconnects = 0
    const shared = createStreamHub({
      base: fake.endpoints.spot.ws,
      backoff: FAST.backoff,
      idleMs: FAST.idleMs,
      stableMs: FAST.stableMs,
      syncMs: FAST.syncMs,
      onReconnected: () => reconnects++,
    })
    const a = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    await until(() => a.events.length === 1)
    expect(reconnects).toBe(0)
    fake.dropAll()
    await until(() => a.events.includes('up:reconnected'))
    expect(reconnects).toBe(1)
  })

  it('握手被 451 拒绝：订阅者拿到「地区」原因，不是一个含糊的断开', async () => {
    fake = await createFakeBinance()
    fake.refuseUpgrades(451)
    const shared = createStreamHub({
      base: fake.endpoints.spot.ws,
      backoff: FAST.backoff,
      idleMs: FAST.idleMs,
      stableMs: FAST.stableMs,
    })
    const a = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    await until(() => a.events.some((event) => event.startsWith('down:')))
    expect(a.events[0]).toContain('地区')
    expect(a.events[0]).toContain('451')
  })

  it('serverShutdown：马上换一条连接，不等它自己断（心跳看门狗设得很长，只有这条通知能触发换连接）', async () => {
    const shared = await hub(60_000)
    const a = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    await until(() => a.events.length === 1)
    fake.sockets('spot')[0].raw(JSON.stringify({ stream: '!serverShutdown', data: { e: 'serverShutdown' } }))
    await until(() => fake.history('spot').length === 2 && fake.sockets('spot').length === 1, '没有换连接')
    await until(() => a.events.includes('up:reconnected'))
  })

  it('币安拒绝了某个订阅：把币安的原话告诉订阅者', async () => {
    const shared = await hub()
    const a = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    await until(() => a.events.length === 1)
    const b = listener()
    fake.rejectSubscribe('Invalid request')
    shared.subscribe('bad@stream', b.on)
    await until(() => b.events.length === 1)
    expect(b.events[0]).toContain('Invalid request')
  })

  it('不是 JSON 的垃圾不会弄坏连接', async () => {
    const shared = await hub()
    const a = listener()
    shared.subscribe('btcusdt@aggTrade', a.on)
    await until(() => a.events.length === 1)
    fake.sockets('spot')[0].raw('not json')
    fake.sockets('spot')[0].push('btcusdt@aggTrade', { ok: true })
    await until(() => a.messages.length === 1)
  })
})
