// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { attachBidAsk } from './attach-bid-ask'
import type { Datafeed, DepthUpdate, FeedStatusListener } from './datafeed'
import type { BidAsk } from '../model/types'

const depth = (time: number, snapshot: boolean, bids: [number, number][], asks: [number, number][]): DepthUpdate => ({
  time,
  snapshot,
  bids: bids.map(([price, amount]) => ({ price, amount })),
  asks: asks.map(([price, amount]) => ({ price, amount })),
})

/** 一个只有盘口的数据源：测试自己推整本、增量、连接状态。 */
function fakeFeed() {
  let push: ((update: DepthUpdate) => void) | null = null
  let status: FeedStatusListener | null = null
  const subscribed: string[] = []
  let stopped = 0
  const feed = {
    subscribeDepth(request, onDepth, onStatus) {
      subscribed.push(request.symbol)
      push = onDepth
      status = onStatus ?? null
      return () => {
        stopped += 1
        push = null
      }
    },
  } as Datafeed
  return {
    feed,
    subscribed,
    stopped: () => stopped,
    send: (update: DepthUpdate) => push?.(update),
    live: (value: boolean) => status?.(value),
    subscribedNow: () => push !== null,
  }
}

/** 记下图上收到过的每个报价。 */
function fakeChart() {
  const received: (BidAsk | null)[] = []
  return { chart: { setBidAsk: (quote: BidAsk | null) => received.push(quote) }, received }
}

describe('attachBidAsk：订单簿接成图上的买一卖一', () => {
  it('整本给最优买价、最优卖价；增量改了最优价，图上的价跟着改', () => {
    const source = fakeFeed()
    const { chart, received } = fakeChart()
    attachBidAsk(chart, source.feed, { symbol: 'SIM1' })
    expect(source.subscribed).toEqual(['SIM1'])
    source.send(
      depth(
        1,
        true,
        [
          [99, 2],
          [98, 5],
        ],
        [
          [101, 3],
          [102, 4],
        ],
      ),
    )
    expect(received.at(-1)).toEqual({ bid: 99, ask: 101 })
    // 买一被吃掉（量变 0），买二成了买一；卖盘里来了更优的卖价。
    source.send(depth(2, false, [[99, 0]], [[100.5, 1]]))
    expect(received.at(-1)).toEqual({ bid: 98, ask: 100.5 })
  })

  it('一侧没有挂单就是 null，不拿另一侧顶', () => {
    const source = fakeFeed()
    const { chart, received } = fakeChart()
    attachBidAsk(chart, source.feed, { symbol: 'SIM1' })
    source.send(depth(1, true, [[99, 2]], []))
    expect(received.at(-1)).toEqual({ bid: 99, ask: null })
  })

  it('断线：摘掉图上的价；重连后整本到了再画，之前的增量没有底不画', () => {
    const source = fakeFeed()
    const { chart, received } = fakeChart()
    attachBidAsk(chart, source.feed, { symbol: 'SIM1' })
    source.send(depth(1, true, [[99, 2]], [[101, 3]]))
    source.live(false)
    expect(received.at(-1)).toBeNull()
    // 重连了但整本还没到：只来了增量，丢掉，图上还是没有价（旧的整本已作废）。
    source.live(true)
    const before = received.length
    source.send(depth(2, false, [[99.5, 1]], []))
    expect(received.slice(before).every((quote) => quote === null || (quote.bid === null && quote.ask === null))).toBe(
      true,
    )
    source.send(depth(3, true, [[100, 1]], [[100.5, 1]]))
    expect(received.at(-1)).toEqual({ bid: 100, ask: 100.5 })
  })

  it('数据源没有订单簿：不订阅、图上一个价也没给', () => {
    const { chart, received } = fakeChart()
    const handle = attachBidAsk(chart, {} as Datafeed, { symbol: 'SIM1' })
    handle.detach()
    expect(received).toEqual([])
  })

  it('detach：退订、摘掉图上的价，之后到的订单簿不再理；多次 detach 不出错', () => {
    const source = fakeFeed()
    const { chart, received } = fakeChart()
    const handle = attachBidAsk(chart, source.feed, { symbol: 'SIM1' })
    source.send(depth(1, true, [[99, 2]], [[101, 3]]))
    handle.detach()
    expect(source.stopped()).toBe(1)
    expect(source.subscribedNow()).toBe(false)
    expect(received.at(-1)).toBeNull()
    const count = received.length
    handle.detach()
    expect(received).toHaveLength(count)
    expect(source.stopped()).toBe(1)
  })
})
