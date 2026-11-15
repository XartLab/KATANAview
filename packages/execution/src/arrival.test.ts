// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ARRIVAL_MAX_AGE_MS, pickArrival } from './arrival.ts'
import type { VenueQuote } from './types.ts'

const NOW = 1_000_000

const quote = (patch: Partial<VenueQuote> = {}): VenueQuote => ({
  book: { bid: '99', ask: '101', time: NOW - 2_000 },
  last: { price: '100.5', time: NOW - 3_000 },
  mark: { price: '100.2', time: NOW - 4_000 },
  ...patch,
})

describe('到达价取价顺序与新鲜度（#1992）', () => {
  it('有盘口取中间价（source mid），记买一卖一与盘口自己的数据时间戳', () => {
    expect(pickArrival(quote(), NOW)).toEqual({
      time: NOW,
      bid: '99',
      ask: '101',
      last: null,
      mark: null,
      source: 'mid',
      dataTime: NOW - 2_000,
    })
  })

  it('没有盘口取场所最新成交价（source last），不是标记价', () => {
    const arrival = pickArrival(quote({ book: null }), NOW)
    expect(arrival).toMatchObject({ source: 'last', last: '100.5', mark: null, bid: null, dataTime: NOW - 3_000 })
  })

  it('盘口与最新成交价都没有才取标记价（source mark）', () => {
    const arrival = pickArrival(quote({ book: null, last: null }), NOW)
    expect(arrival).toMatchObject({ source: 'mark', mark: '100.2', last: null, dataTime: NOW - 4_000 })
  })

  it('三样都没有：不记，滑点算不出，不拿别的价顶替', () => {
    expect(pickArrival(quote({ book: null, last: null, mark: null }), NOW)).toBeNull()
    expect(pickArrival(null, NOW)).toBeNull()
    expect(pickArrival(undefined, NOW)).toBeNull()
  })

  it('某一种价陈旧就跳到下一种：盘口过期用最新成交，最新成交也过期用标记价', () => {
    const old = NOW - ARRIVAL_MAX_AGE_MS - 1
    expect(pickArrival(quote({ book: { bid: '99', ask: '101', time: old } }), NOW)?.source).toBe('last')
    const second = quote({ book: { bid: '99', ask: '101', time: old }, last: { price: '100.5', time: old } })
    expect(pickArrival(second, NOW)?.source).toBe('mark')
  })

  it('全部陈旧（比如断线以后）作废：返回 null', () => {
    const old = NOW - ARRIVAL_MAX_AGE_MS - 1
    const stale = {
      book: { bid: '99', ask: '101', time: old },
      last: { price: '100.5', time: old },
      mark: { price: '100.2', time: old },
    }
    expect(pickArrival(stale, NOW)).toBeNull()
  })

  it('刚好等于阈值还算新；数据时间戳比取价时刻还晚（时钟差一点）记成取价时刻，不晚于 time', () => {
    expect(pickArrival(quote({ book: { bid: '99', ask: '101', time: NOW - ARRIVAL_MAX_AGE_MS } }), NOW)?.source).toBe(
      'mid',
    )
    expect(pickArrival(quote({ book: { bid: '99', ask: '101', time: NOW + 500 } }), NOW)?.dataTime).toBe(NOW)
  })
})
