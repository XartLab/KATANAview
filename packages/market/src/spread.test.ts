// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Datafeed } from '@katanaview/chart/datafeed'
import { describe, expect, it } from 'vite-plus/test'
import { emptyFilter, parseSymbolRef } from './catalog'
import type { Instrument, Quote24h } from './instruments'
import { parseSymbolQuery } from './query'
import { parseSpreadRef, ratioBars, searchSpread, spreadFeed, spreadRef } from './spread'

const bar = (time: number, open: number, high = open, low = open, close = open): Bar => ({
  time,
  open,
  high,
  low,
  close,
  volume: 7,
})

const instrument = (ref: string, base: string, product: 'spot' | 'perp' = 'spot'): Instrument => ({
  ref,
  code: `${base}USDT${product === 'perp' ? '.P' : ''}`,
  symbol: `${base}USDT`,
  venue: ref.slice(ref.lastIndexOf('.') + 1),
  category: 'crypto',
  product,
  base,
  quote: 'USDT',
  precision: 2,
  tickSize: 0.01,
})

describe('spread ref', () => {
  it('round trips the two legs, perpetuals included', () => {
    const legs = ['BTCUSDT-PERP.BINANCE', 'ETHUSDT.OKX'] as const
    expect(parseSpreadRef(spreadRef(legs))).toEqual(legs)
    expect(parseSymbolRef(spreadRef(legs))).toMatchObject({ code: 'BTCUSDT.P/ETHUSDT', venue: { id: 'SPREAD' } })
  })

  it('is not an ordinary instrument', () => {
    expect(parseSpreadRef('BTCUSDT.BINANCE')).toBeNull()
    expect(parseSpreadRef('A@SIM/B@SIM/C@SIM.SPREAD')).toBeNull()
  })
})

describe('ratio bars', () => {
  it('divides bars of the same open time and skips the rest', () => {
    const top = [bar(1, 100, 120, 90, 110), bar(2, 200), bar(3, 300)]
    const bottom = [bar(1, 10, 11, 9, 10), bar(3, 0)]
    // 高比高 120/11、低比低 90/9 都落在开收之间：高低取开收的最大最小。
    expect(ratioBars(top, bottom)).toEqual([{ time: 1, open: 10, high: 11, low: 10, close: 11, volume: 0 }])
  })
})

describe('spread feed', () => {
  const source = (history: Bar[]) => {
    const listeners: ((bar: Bar) => void)[] = []
    const feed: Datafeed = {
      getBars: async () => history,
      subscribeBars: (_request, onBar) => {
        listeners.push(onBar)
        return () => listeners.splice(listeners.indexOf(onBar), 1)
      },
    }
    return { feed, listeners, push: (next: Bar) => listeners.forEach((listener) => listener(next)) }
  }

  it('combines history and live bars of the two legs, then unsubscribes both', async () => {
    const top = source([bar(1, 40)])
    const bottom = source([bar(1, 2)])
    const feed = spreadFeed((leg) => (leg.startsWith('A.') ? top.feed : bottom.feed))
    const symbol = spreadRef(['A.SIM', 'B.SIM'])
    const history = await feed.getBars({ symbol, interval: 'D', limit: 10, signal: new AbortController().signal })
    expect(history.map((item) => item.close)).toEqual([20])

    const got: number[] = []
    const stop = feed.subscribeBars({ symbol, interval: 'D' }, (next) => got.push(next.close))
    top.push(bar(2, 50))
    expect(got).toEqual([])
    bottom.push(bar(2, 5))
    // 换根时一条腿先到下一根，另一条腿上一根的迟到更新仍然算得出。
    top.push(bar(3, 60))
    bottom.push(bar(2, 10))
    expect(got).toEqual([10, 5])

    stop()
    expect([...top.listeners, ...bottom.listeners]).toEqual([])
  })
})

describe('spread reconnect', () => {
  it('keeps every unpaired bar while one leg replays its backlog first', () => {
    const listeners: ((bar: Bar) => void)[] = []
    const feed: Datafeed = {
      getBars: async () => [],
      subscribeBars: (_request, onBar) => {
        listeners.push(onBar)
        return () => {}
      },
    }
    const got: number[] = []
    spreadFeed(() => feed).subscribeBars({ symbol: spreadRef(['A.SIM', 'B.SIM']), interval: 'D' }, (next) =>
      got.push(next.time),
    )
    const times = [1, 2, 3, 4, 5]
    for (const listener of listeners) for (const time of times) listener(bar(time, 10))
    expect(got).toEqual(times.map((time) => bar(time, 10).time))
  })
})

describe('spread search', () => {
  const instruments = [
    instrument('BTCUSDT.BINANCE', 'BTC'),
    instrument('ETHUSDT.OKX', 'ETH'),
    instrument('ETHUSDT.BINANCE', 'ETH'),
  ]
  const quotes = new Map<string, Quote24h>()
  const search = (text: string) =>
    searchSpread(instruments, quotes, parseSymbolQuery(text), emptyFilter()).flatMap((row) =>
      row.instruments.map((item) => item.instrument.ref),
    )

  it('builds one row, preferring the same venue for the second leg', () => {
    expect(search('BTCUSDT/ETHUSDT')).toEqual([spreadRef(['BTCUSDT.BINANCE', 'ETHUSDT.BINANCE'])])
    expect(search('btc/eth')).toEqual([spreadRef(['BTCUSDT.BINANCE', 'ETHUSDT.BINANCE'])])
  })

  it('takes a bare asset name as the coin, not the ETF with the same ticker', () => {
    const etf = { ...instrument('BTC.ARCX', 'BTC'), code: 'BTC', symbol: 'BTC', category: 'stocks' as const }
    const rows = searchSpread([etf, ...instruments], quotes, parseSymbolQuery('BTC/ETH'), emptyFilter())
    expect(rows[0].instruments[0].instrument.ref).toBe(spreadRef(['BTCUSDT.BINANCE', 'ETHUSDT.BINANCE']))
  })

  it('applies the class and market typed before the ratio to both legs', () => {
    const etf = (code: string) => ({
      ...instrument(`${code}.ARCX`, code),
      code,
      symbol: code,
      category: 'stocks' as const,
    })
    const all = [etf('BTC'), etf('ETH'), ...instruments]
    for (const text of ['stocks BTC/ETH', 'us BTC/ETH']) {
      const rows = searchSpread(all, quotes, parseSymbolQuery(text), emptyFilter())
      expect(rows[0].instruments[0].instrument.ref).toBe(spreadRef(['BTC.ARCX', 'ETH.ARCX']))
    }
  })

  it('gives nothing when a leg is not an exact code', () => {
    expect(search('BTC/DOGE')).toEqual([])
    expect(search('BTC/ET')).toEqual([])
    expect(search('BTC/BTC')).toEqual([])
    expect(search('BTCUSDT')).toEqual([])
  })
})
