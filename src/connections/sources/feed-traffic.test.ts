// SPDX-License-Identifier: AGPL-3.0-only
import { WireError } from '@katanaview/market/wire/protocol'
import type { Channel, ChannelHandlers, Link, LinkState } from '@katanaview/market/wire/link'
import { describe, expect, it, vi } from 'vite-plus/test'
import { attachFeedTraffic, createFeedTraffic, reportFeedTraffic, type FeedTrafficMessage } from './feed-traffic'

// 行情源上的流量（#1666）：订阅数、最近数据的时刻、链路断了的处理、Worker 的报告合进主线程。链路是假的，时钟由测试给。

function fakeLink() {
  const handlers: ChannelHandlers[] = []
  const opened: string[] = []
  const listeners = new Set<(state: LinkState) => void>()
  let state: LinkState = 'up'
  const link: Link = {
    open(op, _params, h): Channel {
      opened.push(op)
      handlers.push(h)
      return { close() {} }
    },
    state: () => state,
    onState: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    link,
    handlers,
    opened,
    setState(next: LinkState) {
      state = next
      for (const listener of listeners) listener(next)
    },
  }
}

const noop: ChannelHandlers = { data() {}, status() {}, done() {}, error() {} }
const clock = () => {
  let at = 1_000
  return { now: () => at, set: (next: number) => void (at = next) }
}

describe('订阅数与最近数据', () => {
  it('行情订阅按数据源数；数据帧盖上时刻；关掉就少一个', () => {
    const time = clock()
    const traffic = createFeedTraffic(time.now)
    const net = fakeLink()
    const link = traffic.track(net.link)
    const a = link.open('quotes.subscribe', { source: 'sim', symbols: ['X'] } as never, noop)
    link.open('trades.subscribe', { source: 'sim', symbol: 'X' } as never, noop)
    link.open('quotes.subscribe', { source: 'binance', symbols: ['X'] } as never, noop)
    expect(traffic.snapshot().get('sim')).toMatchObject({
      source: 'sim',
      subscriptions: 2,
      lastDataAt: null,
      since: 1_000,
    })
    time.set(5_000)
    net.handlers[0].data({})
    expect(traffic.snapshot().get('sim')).toMatchObject({ subscriptions: 2, lastDataAt: 5_000, since: 1_000 })
    expect(traffic.snapshot().get('binance')).toMatchObject({ subscriptions: 1, lastDataAt: null })
    a.close()
    expect(traffic.snapshot().get('sim')).toMatchObject({ subscriptions: 1 })
  })

  it('请求类、回放、账户通道不算行情订阅', () => {
    const traffic = createFeedTraffic(clock().now)
    const net = fakeLink()
    const link = traffic.track(net.link)
    link.open('bars.get', { source: 'sim' } as never, noop)
    link.open('quotes.subscribe', { source: 'sim', replay: { time: 1 } } as never, noop)
    link.open('account.watch', { source: 'sim' } as never, noop)
    link.open('sources.watch', {} as never, noop)
    expect(net.opened).toHaveLength(4)
    expect(traffic.snapshot().size).toBe(0)
  })

  it('订阅数变了才通知；数据帧到达不通知', () => {
    const traffic = createFeedTraffic(clock().now)
    const net = fakeLink()
    const listener = vi.fn()
    traffic.subscribe(listener)
    const link = traffic.track(net.link)
    link.open('quotes.subscribe', { source: 'sim' } as never, noop)
    expect(listener).toHaveBeenCalledTimes(1)
    net.handlers[0].data({})
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('链路断了', () => {
  it('通道以 disconnected 结束，订阅者在等重订：仍算订阅，since 不重置；链路连上后清零', () => {
    const time = clock()
    const traffic = createFeedTraffic(time.now)
    const net = fakeLink()
    const link = traffic.track(net.link)
    link.open('quotes.subscribe', { source: 'sim' } as never, noop)
    time.set(2_000)
    net.setState('down')
    net.handlers[0].error(new WireError('disconnected', '断了'))
    expect(traffic.snapshot().get('sim')).toMatchObject({ subscriptions: 1, since: 1_000 })
    // 订阅者重订：旧的停放数清零，新通道计入。
    time.set(3_000)
    net.setState('up')
    link.open('quotes.subscribe', { source: 'sim' } as never, noop)
    expect(traffic.snapshot().get('sim')).toMatchObject({ subscriptions: 1, since: 3_000 })
  })

  it('服务端报错、通道正常结束：不停放，订阅数减一，没订阅了 since 清掉', () => {
    const traffic = createFeedTraffic(clock().now)
    const net = fakeLink()
    const link = traffic.track(net.link)
    link.open('quotes.subscribe', { source: 'sim' } as never, noop)
    net.handlers[0].data({})
    net.handlers[0].error(new WireError('internal', '出错了'))
    expect(traffic.snapshot().get('sim')).toMatchObject({ subscriptions: 0, since: null })
  })
})

describe('Worker 的报告', () => {
  it('合进主线程：订阅数相加，最近数据取最晚，since 取最早；报告整份替换', () => {
    const time = clock()
    const traffic = createFeedTraffic(time.now)
    const net = fakeLink()
    traffic.track(net.link).open('quotes.subscribe', { source: 'sim' } as never, noop)
    net.handlers[0].data({})
    traffic.absorb('paint', [{ source: 'sim', subscriptions: 2, lastDataAt: 9_000, since: 500 }])
    expect(traffic.snapshot().get('sim')).toMatchObject({
      source: 'sim',
      subscriptions: 3,
      lastDataAt: 9_000,
      since: 500,
    })
    traffic.absorb('paint', [])
    expect(traffic.snapshot().get('sim')).toMatchObject({ subscriptions: 1, lastDataAt: 1_000 })
  })

  it('Worker 一侧每个间隔报一次，没变不重发；主线程只收对应 Worker 的报告', () => {
    vi.useFakeTimers()
    try {
      const worker = createFeedTraffic(clock().now)
      const net = fakeLink()
      worker.track(net.link).open('quotes.subscribe', { source: 'sim' } as never, noop)
      const sent: FeedTrafficMessage[] = []
      const stop = reportFeedTraffic('paint', { postMessage: (message) => void sent.push(message) }, worker, 1000)
      vi.advanceTimersByTime(3_000)
      stop()
      expect(sent).toHaveLength(1)
      expect(sent[0]).toMatchObject({ type: 'feed-traffic', worker: 'paint' })

      const main = createFeedTraffic(clock().now)
      const target = new EventTarget()
      attachFeedTraffic(target, 'paint', main)
      target.dispatchEvent(
        new MessageEvent('message', { data: { type: 'feed-traffic', worker: 'flow', entries: sent[0].entries } }),
      )
      expect(main.snapshot().size).toBe(0)
      target.dispatchEvent(new MessageEvent('message', { data: sent[0] }))
      expect(main.snapshot().get('sim')).toMatchObject({ subscriptions: 1 })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('按品种追踪到达节奏', () => {
  it('热门品种（每秒一帧）攒够 12 条后阈值收紧到 5 秒；冷门品种（每 60 秒一帧）放宽到 180 秒', () => {
    const time = clock()
    const traffic = createFeedTraffic(time.now)
    const net = fakeLink()
    const link = traffic.track(net.link)
    link.open('trades.subscribe', { source: 'binance', symbol: 'BTCUSDT.BINANCE' } as never, noop)
    link.open('trades.subscribe', { source: 'binance', symbol: 'KSMUSD.BINANCE' } as never, noop)
    for (let i = 1; i <= 15; i++) {
      time.set(1_000 + i * 1_000)
      net.handlers[0].data({})
    }
    for (let i = 1; i <= 15; i++) {
      time.set(1_000 + i * 60_000)
      net.handlers[1].data({})
    }
    const streams = traffic.snapshot().get('binance')?.streams ?? []
    const btc = streams.find((s) => s.symbol === 'BTCUSDT.BINANCE')
    const ksm = streams.find((s) => s.symbol === 'KSMUSD.BINANCE')
    expect(btc).toMatchObject({ staleMs: 5_000, sparse: false })
    expect(ksm).toMatchObject({ staleMs: 180_000, sparse: false })
  })

  it('跨线程合并同一路流时保留样本更多、阈值更准的一份', () => {
    const time = clock()
    const traffic = createFeedTraffic(time.now)
    const net = fakeLink()
    traffic.track(net.link).open('bars.subscribe', { source: 'sim', symbol: 'SIM1.SIM' } as never, noop)
    traffic.absorb('paint', [
      {
        source: 'sim',
        subscriptions: 1,
        lastDataAt: 20_000,
        since: 1_000,
        streams: [
          {
            key: 'bars.subscribe:SIM1.SIM',
            symbol: 'SIM1.SIM',
            lastDataAt: 20_000,
            since: 1_000,
            staleMs: 5_000,
            samples: 20,
            sparse: false,
          },
        ],
      },
    ])
    const merged = traffic
      .snapshot()
      .get('sim')
      ?.streams?.find((s) => s.key === 'bars.subscribe:SIM1.SIM')
    expect(merged).toMatchObject({ staleMs: 5_000, samples: 20, lastDataAt: 20_000 })
  })
})
