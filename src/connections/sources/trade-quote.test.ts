// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import type { DataSource } from './source-types'
import { createTradeQuoteFollower, NO_TRADE_QUOTE, watchTradeQuote, type TradeQuote } from './trade-quote'

const REF = 'BTC-USDT-SWAP.OKX'

function rig(from?: TradeQuote, offline?: string) {
  let push: (last: number, ref?: string) => void = () => {}
  let status: (live: boolean) => void = () => {}
  let at = 1000
  const seen: TradeQuote[] = []
  const subscribeQuotes: DataSource['subscribeQuotes'] = (_refs, onQuotes, onStatus) => {
    push = (last, ref = REF) => onQuotes(new Map([[ref, { last } as Quote24h]]))
    status = (live) => onStatus?.(live)
    return () => {}
  }
  watchTradeQuote(
    { subscribeQuotes, ...(offline ? { offline } : {}) },
    REF,
    (next) => seen.push(next),
    from,
    () => at,
  )
  return {
    push: (last: number, ref?: string) => push(last, ref),
    status: (live: boolean) => status(live),
    seen,
    at: (t: number) => (at = t),
  }
}

describe('下单用的现价', () => {
  it('断流后没有价、记下断开的时刻；只是连回来不算恢复，等到新的一笔才有价', () => {
    const { push, status, seen, at } = rig()
    push(110)
    expect(seen.at(-1)).toEqual({ quote: { last: 110 }, lostAt: null })
    at(2000)
    status(false)
    expect(seen.at(-1)).toEqual({ quote: null, lostAt: 2000 })
    at(3000)
    status(false)
    status(true)
    push(100, 'ETH-USDT-SWAP.OKX')
    expect(seen.at(-1)).toEqual({ quote: null, lostAt: 2000 })
    push(111)
    expect(seen.at(-1)).toEqual({ quote: { last: 111 }, lostAt: null })
  })

  it('服务到交易所断了：不订阅，原来的价作废；重订时断开的时刻不重置', () => {
    const live = rig({ quote: { last: 110 } as Quote24h, lostAt: null }, 'OKX 断开')
    live.push(100)
    expect(live.seen).toEqual([{ quote: null, lostAt: 1000 }])
    const again = rig({ quote: null, lostAt: 500 })
    again.status(false)
    expect(again.seen).toEqual([])
    expect(NO_TRADE_QUOTE).toEqual({ quote: null, lostAt: null })
  })

  it('换到别的品种再换回来、数据源移除后重新接入：离开前的价都不算，要等新的一笔', () => {
    const pushes = new Map<string, (last: number) => void>()
    const source = (): Pick<DataSource, 'id' | 'subscribeQuotes'> => ({
      id: 'service:binance',
      subscribeQuotes: ([ref], onQuotes) => {
        pushes.set(ref!, (last) => onQuotes(new Map([[ref!, { last } as Quote24h]])))
        return () => {}
      },
    })
    let now: TradeQuote = NO_TRADE_QUOTE
    const follow = createTradeQuoteFollower((held) => (now = held.state))
    const first = source()
    follow('BTC', first)
    pushes.get('BTC')!(111)
    expect(now.quote?.last).toBe(111)
    // 同一个品种重订（数据源的声明变了）：价接着用
    follow('BTC', source())
    expect(now.quote?.last).toBe(111)
    follow('ETH', first)
    follow('BTC', first)
    expect(now).toEqual(NO_TRADE_QUOTE)
    pushes.get('BTC')!(112)
    expect(now.quote?.last).toBe(112)
    follow('BTC', null)
    follow('BTC', first)
    expect(now).toEqual(NO_TRADE_QUOTE)
  })
})
