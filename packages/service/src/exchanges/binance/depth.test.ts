// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { DepthUpdate } from '@katanaview/market/datafeed'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { createDepth } from './depth.ts'
import {
  FAST,
  futuresRest,
  marketsOn,
  sampleExchange,
  spotRest,
  until,
  wait,
  wsMessages,
} from '../../dev/binance-test-support.ts'

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})
const depth = () => createDepth({ markets: marketsOn(fake), known: async () => true, retryMs: FAST.retryMs })

const level = (price: number, amount: number) => ({ price, amount })
const event = (U: number, u: number, b: [string, string][] = [], a: [string, string][] = [], pu?: number) => ({
  e: 'depthUpdate',
  E: 1000 + u,
  s: 'BTCUSDT',
  U,
  u,
  ...(pu === undefined ? {} : { pu }),
  b,
  a,
})
const snapshot = (lastUpdateId: number, b: [string, string][], a: [string, string][]) => ({
  lastUpdateId,
  bids: b,
  asks: a,
})

/** 把币安 REST 快照登记成「按调用次序给不同的快照」。 */
const serveSnapshots = (product: 'spot' | 'perp', bodies: unknown[]) =>
  fake.on(product, product === 'spot' ? '/api/v3/depth' : '/fapi/v1/depth', (_request, count) => ({
    body: bodies[Math.min(count, bodies.length) - 1],
  }))

describe('实时订单簿 subscribeDepth（现货）', () => {
  const subscribe = async (symbol = 'BTCUSDT.BINANCE') => {
    const updates: DepthUpdate[] = []
    const status: [boolean, string | undefined][] = []
    const stop = depth().subscribeDepth(
      { symbol },
      (update) => updates.push(update),
      (ok, message) => status.push([ok, message === undefined ? undefined : textOf(message)]),
    )
    const route = symbol.includes('.P@') ? 'public' : 'spot'
    await until(() => fake.sockets(route).length === 1 && fake.sockets(route)[0].streams.has('btcusdt@depth@100ms'))
    return { updates, status, stop, conn: () => fake.sockets(route)[0] }
  }

  it('先缓冲事件、再取快照（1000 档）、丢掉已含在快照里的事件，先推整本再推增量', async () => {
    fake = await sampleExchange()
    serveSnapshots('spot', [
      snapshot(
        100,
        [
          ['10', '9'],
          ['9', '3'],
        ],
        [['11', '1']],
      ),
    ])
    const { updates, status, conn, stop } = await subscribe()
    await until(() => status.some(([ok]) => ok))
    // 取快照时带 limit=1000
    expect(fake.requests.find((request) => request.path === '/api/v3/depth')!.query).toMatchObject({
      symbol: 'BTCUSDT',
      limit: '1000',
    })
    expect(updates[0]).toMatchObject({ snapshot: true, bids: [level(10, 9), level(9, 3)], asks: [level(11, 1)] })
    conn().push('btcusdt@depth@100ms', event(95, 100, [['10', '1']])) // 已含在快照里
    conn().push('btcusdt@depth@100ms', event(101, 103, [['10', '5']], [['11', '0']]))
    await until(() => updates.length === 2)
    expect(updates[1]).toMatchObject({ snapshot: false, bids: [level(10, 5)], asks: [level(11, 0)] })
    stop()
  })

  it('事件比快照先到：缓冲着，快照一到就套用缓冲里够得着的', async () => {
    fake = await sampleExchange()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    fake.on('spot', '/api/v3/depth', async () => {
      await gate
      return { body: snapshot(101, [['10', '1']], []) }
    })
    const { updates, conn, stop } = await subscribe()
    conn().push('btcusdt@depth@100ms', event(101, 102, [['10', '2']]))
    conn().push('btcusdt@depth@100ms', event(103, 104, [['10', '3']]))
    await wait(30)
    expect(updates).toHaveLength(0)
    release()
    await until(() => updates.length === 1)
    expect(updates[0]).toMatchObject({ snapshot: true, bids: [level(10, 3)] })
    stop()
  })

  it('序号断了（漏了事件）：重新取快照，推一次新的整本（订阅者据此清空重填，不留旧簿残影）', async () => {
    fake = await sampleExchange()
    serveSnapshots('spot', [snapshot(100, [['10', '1']], []), snapshot(300, [['20', '7']], [])])
    const { updates, status, conn, stop } = await subscribe()
    await until(() => updates.length === 1)
    conn().push('btcusdt@depth@100ms', event(101, 102, [['10', '2']]))
    await until(() => updates.length === 2)
    conn().push('btcusdt@depth@100ms', event(200, 210, [['10', '9']])) // 103..199 漏了
    await until(() => updates.length === 3, '没有重新取快照')
    expect(fake.count('spot', '/api/v3/depth')).toBe(2)
    expect(updates[2]).toMatchObject({ snapshot: true, bids: [level(20, 7)] })
    expect(status.some(([ok, message]) => !ok && message?.includes('重新取订单簿快照'))).toBe(true)
    // 新簿对齐以后能继续接增量：快照 300 之后的第一个事件要跨过 301。
    conn().push('btcusdt@depth@100ms', event(299, 305, [['20', '8']]))
    await until(() => updates.length === 4)
    expect(updates[3]).toMatchObject({ snapshot: false, bids: [level(20, 8)] })
    stop()
  })

  it('快照比缓冲里第一个事件的 U 还旧：按币安文档再取一份，直到对得上', async () => {
    fake = await sampleExchange()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    fake.on('spot', '/api/v3/depth', async (_request, count) => {
      if (count === 1) await gate
      return { body: count === 1 ? snapshot(50, [['10', '1']], []) : snapshot(205, [['10', '2']], []) }
    })
    const { updates, conn, stop } = await subscribe()
    conn().push('btcusdt@depth@100ms', event(200, 210, [['10', '3']]))
    await wait(20)
    release()
    await until(() => updates.length === 1)
    expect(fake.count('spot', '/api/v3/depth')).toBe(2)
    expect(updates[0]).toMatchObject({ snapshot: true, bids: [level(10, 3)] }) // 205 的快照 + 缓冲里的 (200,210)
    stop()
  })

  it('断线重连：重新取快照再推整本，断开期间面板收到「没连上」', async () => {
    fake = await sampleExchange()
    serveSnapshots('spot', [snapshot(100, [['10', '1']], []), snapshot(500, [['30', '4']], [])])
    const { updates, status, conn, stop } = await subscribe()
    await until(() => updates.length === 1)
    const first = conn()
    first.drop()
    await until(() => fake.sockets('spot').length === 1 && fake.sockets('spot')[0] !== first, '没有重连')
    await until(() => updates.length === 2, '重连后没有重新推整本')
    expect(updates[1]).toMatchObject({ snapshot: true, bids: [level(30, 4)] })
    expect(status.some(([ok, message]) => !ok && message?.includes('断开'))).toBe(true)
    stop()
  })

  it('快照取不下来：报原因，不推假的订单簿', async () => {
    fake = await sampleExchange()
    fake.on('spot', '/api/v3/depth', { status: 400, body: { code: -1121, msg: 'Invalid symbol.' } })
    const { updates, status, stop } = await subscribe()
    await until(() => status.some(([ok, message]) => !ok && message?.includes('订单簿快照没取到') === true))
    expect(updates).toHaveLength(0)
    stop()
  })

  it('同一个品种的多个订阅者共用一份：一条流、一次快照；后来的马上拿到当前的整本；都走了才关连接', async () => {
    fake = await sampleExchange()
    serveSnapshots('spot', [snapshot(100, [['10', '1']], [])])
    const feed = depth()
    const a: DepthUpdate[] = []
    const b: DepthUpdate[] = []
    const stopA = feed.subscribeDepth({ symbol: 'BTCUSDT.BINANCE' }, (update) => a.push(update))
    await until(() => a.length === 1)
    const stopB = feed.subscribeDepth({ symbol: 'BTCUSDT.BINANCE' }, (update) => b.push(update))
    expect(b[0]).toMatchObject({ snapshot: true, bids: [level(10, 1)] })
    expect(fake.count('spot', '/api/v3/depth')).toBe(1)
    stopA()
    expect(fake.sockets('spot')).toHaveLength(1)
    stopB()
    await until(() => fake.sockets('spot').length === 0)
  })

  it('真实样本：用真实的快照与真实差量走一遍，簿里的数是快照加差量', async () => {
    fake = await sampleExchange()
    const events = (wsMessages.spot_ws['btcusdt@depth@100ms'] as { data: ReturnType<typeof event> }[]).map(
      (item) => item.data,
    )
    serveSnapshots('spot', [{ ...spotRest.spot_depth_limit5, lastUpdateId: events[0].u }])
    const { updates, conn, stop } = await subscribe()
    await until(() => updates.length === 1)
    expect(updates[0].bids[0]).toEqual(level(81650.26, 5.60711))
    conn().push('btcusdt@depth@100ms', events[0]) // u == 快照 id：已含在快照里
    conn().push('btcusdt@depth@100ms', events[1])
    await until(() => updates.length === 2)
    expect(updates[1].snapshot).toBe(false)
    expect(updates[1].bids).toContainEqual(level(81661.61, 0.0142))
    stop()
  })
})

describe('实时订单簿（U 本位永续）', () => {
  it('在 /public 连接上订，用 pu 接序号；第一个事件够不着快照就重取', async () => {
    fake = await sampleExchange()
    const events = (wsMessages.fut_ws['btcusdt@depth@100ms'] as { data: ReturnType<typeof event> }[]).map(
      (item) => item.data,
    )
    serveSnapshots('perp', [{ ...futuresRest.fut_depth_limit5, lastUpdateId: events[0].u }])
    const updates: DepthUpdate[] = []
    const stop = depth().subscribeDepth({ symbol: 'BTCUSDT-PERP.BINANCE' }, (update) => updates.push(update))
    await until(
      () => fake.sockets('public').length === 1 && fake.sockets('public')[0].streams.has('btcusdt@depth@100ms'),
    )
    expect(fake.sockets('market')).toHaveLength(0) // 盘口不在 /market 上
    await until(() => updates.length === 1)
    expect(fake.requests.find((request) => request.path === '/fapi/v1/depth')!.query).toMatchObject({ limit: '1000' })
    const conn = fake.sockets('public')[0]
    conn.push('btcusdt@depth@100ms', events[0])
    conn.push('btcusdt@depth@100ms', events[1])
    await until(() => updates.length === 3)
    expect(updates[1].snapshot).toBe(false)
    stop()
  })

  it('pu 对不上上一个 u：重新取快照', async () => {
    fake = await sampleExchange()
    serveSnapshots('perp', [snapshot(100, [['10', '1']], []), snapshot(400, [['11', '1']], [])])
    const updates: DepthUpdate[] = []
    const stop = depth().subscribeDepth({ symbol: 'BTCUSDT-PERP.BINANCE' }, (update) => updates.push(update))
    await until(() => fake.sockets('public').length === 1)
    await until(() => updates.length === 1)
    const conn = fake.sockets('public')[0]
    conn.push('btcusdt@depth@100ms', event(99, 105, [['10', '2']], [], 98))
    await until(() => updates.length === 2)
    conn.push('btcusdt@depth@100ms', event(106, 110, [['10', '3']], [], 999)) // 应该是 105
    await until(() => updates.length === 3, '序号断了没有重取')
    expect(updates[2]).toMatchObject({ snapshot: true, bids: [level(11, 1)] })
    stop()
  })
})
