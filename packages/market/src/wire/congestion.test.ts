// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Datafeed } from '@katanaview/chart/datafeed'
import { createReplayRegistry } from './clock.ts'
import type { ServerFrame } from './protocol.ts'
import { createChannelServer, type ChannelServer } from './serve.ts'
import type { ServedSource } from './source.ts'
import { manualClock, sourceInfo, SIM1, SIM2, START } from './test-support.ts'

// 出站堵了（传输层说 congested）时各订阅怎么办：K 线与行情合并只留最新，逐笔、强平、盘口以 slow_consumer 结束（逐笔与强平带 since），请求的回答照发。
// 还有开通道的限流。直接对着 ChannelServer 测，传输层是个记帧的假桩，数据源是手动推数据的假桩（不靠模拟市场刚好在这几秒里有没有数据）。

type Push = (value: unknown) => void

function setup(limits: { maxChannels?: number; opensPerSecond?: number; now?: () => number } = {}) {
  const clock = manualClock(START)
  const info = sourceInfo([], true)
  const frames: ServerFrame[] = []
  let congested = false
  const pushers: Record<string, Push> = {}
  const live = (name: string) => (_args: unknown, on: Push, onStatus?: (live: boolean) => void) => {
    pushers[name] = on
    onStatus?.(true)
    return () => {
      delete pushers[name]
    }
  }
  const source: ServedSource = {
    feed: {
      getBars: async () => [{ time: START, open: 1, high: 1, low: 1, close: 1, volume: 1 }],
      subscribeBars: live('bars'),
      subscribeTrades: live('trades'),
      getTrades: async () => [],
      subscribeLiquidations: live('liquidations'),
      getLiquidations: async () => [],
      subscribeDepth: live('depth'),
    } as unknown as Datafeed,
    subscribeQuotes: (_refs, on, onStatus) => {
      pushers.quotes = on as Push
      pushers.quotesLive = (live) => onStatus?.(live as boolean)
      return () => {
        delete pushers.quotes
        delete pushers.quotesLive
      }
    },
    account: {
      subscribe(onEvent, onStatus) {
        pushers.account = onEvent as Push
        onStatus(true)
        return () => {
          delete pushers.account
        }
      },
    },
  }
  const server: ChannelServer = createChannelServer({
    version: 'test',
    // 这一侧是界面（ui 角色）：account.watch 只给 ui（#424）
    role: 'ui',
    clock,
    replays: createReplayRegistry(clock),
    sources: { list: () => [info], subscribe: () => () => {} },
    resolve: () => source,
    send: (text) => frames.push(JSON.parse(text) as ServerFrame),
    congested: () => congested,
    limits,
    protocolError: () => {},
  })
  server.start()
  const open = (id: string, op: string, params: Record<string, unknown>) =>
    server.receive(JSON.stringify({ type: 'open', id, op, params: { source: 'sim', ...params } }))
  const of = (id: string) => frames.filter((frame) => 'id' in frame && frame.id === id)
  return {
    server,
    open,
    frames,
    of,
    push: (name: string, value: unknown) => pushers[name](value),
    data: (id: string) =>
      of(id)
        .filter((frame): frame is Extract<ServerFrame, { type: 'data' }> => frame.type === 'data')
        .map((frame) => frame.body),
    setCongested(value: boolean) {
      congested = value
      if (!value) server.drain()
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const bar = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 })
const quote = (last: number) => ({ last, change: 0, volume: 1 })

describe('堵着时的订阅策略', () => {
  it('K 线合并：堵着时同一根只留最新，松下来一次放出去，之后恢复逐条', async () => {
    const t = setup()
    t.open('b', 'bars.subscribe', { symbol: SIM1, interval: 'M1' })
    await settle()
    t.push('bars', bar(60_000, 1))
    expect(t.data('b')).toEqual([[bar(60_000, 1)]])
    t.setCongested(true)
    t.push('bars', bar(60_000, 2))
    t.push('bars', bar(60_000, 3))
    t.push('bars', bar(120_000, 4))
    t.push('bars', bar(120_000, 5))
    // 堵着：一帧也没发出去。
    expect(t.data('b')).toHaveLength(1)
    t.setCongested(false)
    // 同一根只留最新，按先后，一帧放出。
    expect(t.data('b')).toEqual([[bar(60_000, 1)], [bar(60_000, 3), bar(120_000, 5)]])
    t.push('bars', bar(120_000, 6))
    expect(t.data('b').at(-1)).toEqual([bar(120_000, 6)])
  })

  it('行情合并：堵着时每个品种只留最新一条', async () => {
    const t = setup()
    t.open('q', 'quotes.subscribe', { refs: [SIM1, SIM2] })
    await settle()
    t.setCongested(true)
    t.push('quotes', new Map([[SIM1, quote(1)]]))
    t.push(
      'quotes',
      new Map([
        [SIM1, quote(2)],
        [SIM2, quote(7)],
      ]),
    )
    t.push('quotes', new Map([[SIM1, quote(3)]]))
    expect(t.data('q')).toHaveLength(0)
    t.setCongested(false)
    expect(t.data('q')).toEqual([
      [
        [SIM1, quote(3)],
        [SIM2, quote(7)],
      ],
    ])
  })

  it('行情堵着时断流：积压的旧报价作废，松下来不再发；连回来以后的新报价照发', async () => {
    const t = setup()
    t.open('q', 'quotes.subscribe', { refs: [SIM1] })
    await settle()
    t.push('quotes', new Map([[SIM1, quote(100)]]))
    t.setCongested(true)
    t.push('quotes', new Map([[SIM1, quote(101)]]))
    t.push('quotesLive', false)
    t.setCongested(false)
    expect(t.data('q')).toEqual([[[SIM1, quote(100)]]])
    expect(t.of('q').at(-1)).toMatchObject({ type: 'status', live: false })
    t.push('quotesLive', true)
    t.push('quotes', new Map([[SIM1, quote(102)]]))
    expect(t.data('q').at(-1)).toEqual([[SIM1, quote(102)]])
  })

  it('逐笔、强平、订单簿不合并：堵着时以 slow_consumer 结束；逐笔与强平带 since', async () => {
    const t = setup()
    t.open('t', 'trades.subscribe', { symbol: SIM1 })
    t.open('l', 'liquidations.subscribe', { symbol: SIM1 })
    t.open('d', 'depth.subscribe', { symbol: SIM1 })
    await settle()
    t.push('trades', [{ time: START + 1, id: 'a', price: 1, size: 1, side: 'buy' }])
    t.setCongested(true)
    t.push('trades', [{ time: START + 2, id: 'b', price: 1, size: 1, side: 'buy' }])
    t.push('liquidations', [{ time: START + 2, id: 'x', price: 1, size: 1, side: 'sell' }])
    t.push('depth', { time: START + 2, snapshot: false, bids: [], asks: [] })
    const error = (id: string) => t.of(id).find((frame) => frame.type === 'error')
    // 逐笔发过 a：从 a 之后重订，b 不会丢也不会重。
    expect(error('t')).toMatchObject({ code: 'slow_consumer', since: { time: START + 1, id: 'a' } })
    // 强平订阅以后没发过：since 是订阅那一刻，重订不会漏。
    expect(error('l')).toMatchObject({ code: 'slow_consumer', since: { time: START, id: '' } })
    expect(error('d')).toMatchObject({ code: 'slow_consumer' })
    expect((error('d') as { since?: unknown }).since).toBeUndefined()
    // 结束就是结束：之后再没有这几条通道的帧，数据源上的订阅也取消了。
    const count = t.frames.length
    t.setCongested(false)
    expect(t.frames).toHaveLength(count)
    expect(() => t.push('trades', [])).toThrow()
  })

  it('账户事件是增量，不能丢也不能合并：堵着时以 slow_consumer 结束，客户端重订拿新的快照', async () => {
    const t = setup()
    t.open('a', 'account.watch', {})
    await settle()
    t.push('account', { type: 'positions', positions: [] })
    expect(t.data('a')).toHaveLength(1)
    t.setCongested(true)
    t.push('account', { type: 'fills', fills: [] })
    const error = t.of('a').find((frame) => frame.type === 'error')
    expect(error).toMatchObject({ code: 'slow_consumer' })
    expect((error as { since?: unknown }).since).toBeUndefined()
    // 结束了就是结束了：松下来也不再发这条通道的帧，数据源上的订阅取消了。
    const count = t.frames.length
    t.setCongested(false)
    expect(t.frames).toHaveLength(count)
    expect(() => t.push('account', {})).toThrow()
  })

  it('请求的回答不受堵的影响', async () => {
    const t = setup()
    t.setCongested(true)
    t.open('r', 'bars.get', { symbol: SIM1, interval: 'M1', limit: 5 })
    await settle()
    expect(t.of('r').map((frame) => frame.type)).toEqual(['data', 'done'])
  })
})

describe('开通道的限流', () => {
  it('每秒最多开 opensPerSecond 条，超了 rate_limited，下一个窗口恢复', () => {
    let now = 1_000_000
    const t = setup({ opensPerSecond: 3, now: () => now })
    for (let i = 0; i < 5; i += 1) t.open(`c${i}`, 'bars.get', { symbol: SIM1, interval: 'M1', limit: 1 })
    const limited = (id: string) => t.of(id).some((frame) => frame.type === 'error' && frame.code === 'rate_limited')
    expect([0, 1, 2].map((i) => limited(`c${i}`))).toEqual([false, false, false])
    expect([3, 4].map((i) => limited(`c${i}`))).toEqual([true, true])
    now += 1000
    t.open('c5', 'bars.get', { symbol: SIM1, interval: 'M1', limit: 1 })
    expect(limited('c5')).toBe(false)
  })

  it('一条连接最多 maxChannels 条通道，关掉一条就又能开', async () => {
    const t = setup({ maxChannels: 2 })
    t.open('a', 'bars.subscribe', { symbol: SIM1, interval: 'M1' })
    t.open('b', 'bars.subscribe', { symbol: SIM1, interval: 'M5' })
    t.open('c', 'bars.subscribe', { symbol: SIM1, interval: 'H1' })
    expect(t.of('c')).toMatchObject([{ type: 'error', code: 'rate_limited' }])
    t.server.receive(JSON.stringify({ type: 'close', id: 'a' }))
    t.open('d', 'bars.subscribe', { symbol: SIM1, interval: 'H1' })
    await settle()
    expect(t.of('d').some((frame) => frame.type === 'error')).toBe(false)
  })
})
