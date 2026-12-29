// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Datafeed } from '@katanaview/chart/datafeed'
import { describe, expect, it, vi } from 'vite-plus/test'
import { parseSymbolQuery } from './query'
import { emptyFilter, parseSymbolRef } from './catalog'
import {
  formulaBar,
  formulaBars,
  formulaFeed,
  formulaLegs,
  formulaRef,
  MAX_FORMULA_LEGS,
  parseFormulaRef,
  searchFormula,
} from './formula'
import type { Instrument, Quote24h } from './instruments'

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

const read = (ref: string) => parseFormulaRef(ref)!

describe('formula ref', () => {
  it('round trips, keeping only the parentheses the order needs', () => {
    for (const ref of [
      'BTCUSDT-PERP@BINANCE/ETHUSDT@OKX.FORMULA',
      '(A@X - B@X)/C@X.FORMULA',
      'A@X + (B@X + C@X).FORMULA',
      'A@X^2^0.5.FORMULA',
      '(A@X^2)^0.5.FORMULA',
      '1/EURUSD@X.FORMULA',
      'BRK-B@XNYS*100.FORMULA',
    ])
      expect(formulaRef(read(ref))).toBe(ref)
    expect(formulaRef(read('(A@X*B@X) - 1.FORMULA'))).toBe('A@X*B@X - 1.FORMULA')
    expect(formulaLegs(read('A@X - A@X*B@Y.FORMULA'))).toEqual(['A.X', 'B.Y'])
  })

  it('shows the codes without venues', () => {
    expect(parseSymbolRef('(BTCUSDT-PERP@BINANCE - ETHUSDT@OKX)*2.FORMULA')).toMatchObject({
      code: '(BTCUSDT.P - ETHUSDT)*2',
      venue: { id: 'FORMULA' },
    })
  })

  it('refuses what is not a formula', () => {
    const tooMany = Array.from({ length: MAX_FORMULA_LEGS + 1 }, (_, i) => `A${i}@X`).join('*')
    for (const ref of [
      'BTCUSDT.BINANCE',
      'A@X.FORMULA',
      '1 + 2.FORMULA',
      '- A@X.FORMULA',
      '(A@X*2.FORMULA',
      'A@X B@X.FORMULA',
      'A@FORMULA*2.FORMULA',
      `${tooMany}.FORMULA`,
    ])
      expect(parseFormulaRef(ref), ref).toBeNull()
  })
})

describe('formula bars', () => {
  it('computes open and close from the legs, high and low from all four', () => {
    const history = new Map([
      ['A.X', [bar(1, 100, 120, 90, 110), bar(2, 200)]],
      ['B.X', [bar(1, 40, 80, 30, 50)]],
    ])
    // 差：高减高 40、低减低 60，开收 60、60。时刻 2 缺一条腿，不出。
    expect(formulaBars(read('A@X - B@X.FORMULA'), history)).toEqual([
      { time: 1, open: 60, high: 60, low: 40, close: 60, volume: 0 },
    ])
  })

  it('keeps negative values and drops a division by zero', () => {
    const history = new Map([
      ['A.X', [bar(1, 1), bar(2, 1)]],
      ['B.X', [bar(1, 3), bar(2, 0)]],
    ])
    expect(formulaBars(read('A@X - B@X.FORMULA'), history).map((item) => item.close)).toEqual([-2, 1])
    expect(formulaBars(read('A@X/B@X.FORMULA'), history).map((item) => item.time)).toEqual([1])
  })
})

describe('formula feed', () => {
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

  it('combines history and live bars of every leg, then unsubscribes all', async () => {
    const legs = { 'A.SIM': source([bar(1, 40)]), 'B.SIM': source([bar(1, 2)]), 'C.SIM': source([bar(1, 5)]) }
    const feed = formulaFeed((leg) => legs[leg as keyof typeof legs].feed)
    const symbol = 'A@SIM/B@SIM - C@SIM.FORMULA'
    const history = await feed.getBars({ symbol, interval: 'D', limit: 10, signal: new AbortController().signal })
    expect(history.map((item) => item.close)).toEqual([15])

    const got: number[] = []
    const stop = feed.subscribeBars({ symbol, interval: 'D' }, (next) => got.push(next.close))
    legs['A.SIM'].push(bar(2, 50))
    legs['B.SIM'].push(bar(2, 5))
    expect(got).toEqual([])
    legs['C.SIM'].push(bar(2, 1))
    // 换根时一条腿先到下一根，其他腿上一根的迟到更新仍然算得出。
    legs['A.SIM'].push(bar(3, 60))
    legs['B.SIM'].push(bar(2, 10))
    expect(got).toEqual([9, 4])

    stop()
    expect(Object.values(legs).flatMap((leg) => leg.listeners)).toEqual([])
  })
})

describe('formula division by zero', () => {
  it('drops the bar when an inner step divides by zero', () => {
    const formula = parseFormulaRef('1/(A@SIM/0).FORMULA')!
    expect(formulaBar(formula, () => bar(1, 10))).toBeNull()
  })
})

describe('formula live bar that cannot be computed right after history', () => {
  // 照图表的接法（attachDatafeed）：先订阅、再取历史。
  const setup = () => {
    const listeners = new Map<string, (bar: Bar) => void>()
    const history = new Map([
      ['A.SIM', [bar(1, 10)]],
      ['B.SIM', [bar(1, 2)]],
    ])
    const feed = formulaFeed((leg) => ({
      getBars: async () => history.get(leg)!,
      subscribeBars: (_request, onBar) => {
        listeners.set(leg, onBar)
        return () => {}
      },
    }))
    const symbol = 'A@SIM/B@SIM.FORMULA'
    const reset = vi.fn()
    const got: number[] = []
    feed.subscribeBars({ symbol, interval: 'D' }, (next) => got.push(next.close), undefined, reset)
    const load = () => feed.getBars({ symbol, interval: 'D', limit: 10, signal: new AbortController().signal })
    const push = (leg: string, close: number) => listeners.get(leg)!(bar(1, close))
    return { history, load, push, reset, got }
  }

  it('asks for a reset once when the first live update divides by zero', async () => {
    const { history, load, push, reset, got } = setup()
    expect((await load()).map((item) => item.close)).toEqual([5])
    push('B.SIM', 0)
    push('A.SIM', 10)
    expect(reset).toHaveBeenCalledTimes(1)
    expect(got).toEqual([])

    // 重取后历史里没有这一根了，再推不会又要重取。
    history.set('B.SIM', [bar(1, 0)])
    expect(await load()).toEqual([])
    push('B.SIM', 0)
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('also resets when the zero arrived while history was still loading, without looping', async () => {
    const { load, push, reset } = setup()
    push('B.SIM', 0)
    await load()
    expect(reset).toHaveBeenCalledTimes(1)
    // 历史接口还没跟上实时价时，重取回来同一根不再要第二次。
    await load()
    expect(reset).toHaveBeenCalledTimes(1)
  })
})

describe('formula reconnect', () => {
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
    formulaFeed(() => feed).subscribeBars({ symbol: 'A@SIM/B@SIM.FORMULA', interval: 'D' }, (next) =>
      got.push(next.time),
    )
    const times = [1, 2, 3, 4, 5]
    for (const listener of listeners) for (const time of times) listener(bar(time, 10))
    expect(got).toEqual(times.map((time) => bar(time, 10).time))
  })
})

describe('formula search', () => {
  const instruments = [
    instrument('BTCUSDT.BINANCE', 'BTC'),
    instrument('ETHUSDT.OKX', 'ETH'),
    instrument('ETHUSDT.BINANCE', 'ETH'),
  ]
  const search = (text: string, list = instruments) =>
    searchFormula(list, new Map<string, Quote24h>(), parseSymbolQuery(text), emptyFilter()).flatMap((row) =>
      row.instruments.map((item) => item.instrument.ref),
    )

  it('builds one row, preferring the same venue for later legs', () => {
    expect(search('BTCUSDT/ETHUSDT')).toEqual(['BTCUSDT@BINANCE/ETHUSDT@BINANCE.FORMULA'])
    expect(search('(btc - eth*10) / 2')).toEqual(['(BTCUSDT@BINANCE - ETHUSDT@BINANCE*10)/2.FORMULA'])
  })

  it('takes a bare asset name as the coin, not the ETF with the same ticker', () => {
    const etf = { ...instrument('BTC.ARCX', 'BTC'), code: 'BTC', symbol: 'BTC', category: 'stocks' as const }
    expect(search('BTC/ETH', [etf, ...instruments])).toEqual(['BTCUSDT@BINANCE/ETHUSDT@BINANCE.FORMULA'])
  })

  it('reads a number as a code when an instrument has that code', () => {
    const share = { ...instrument('600519.XSHG', '600519'), code: '600519', symbol: '600519' }
    expect(search('600519/100', [share])).toEqual(['600519@XSHG/100.FORMULA'])
  })

  it('applies the class and market typed before the formula to every leg', () => {
    const etf = (code: string) => ({
      ...instrument(`${code}.ARCX`, code),
      code,
      symbol: code,
      category: 'stocks' as const,
    })
    const all = [etf('BTC'), etf('ETH'), ...instruments]
    for (const text of ['stocks BTC/ETH', 'us BTC/ETH']) {
      expect(search(text, all)).toEqual(['BTC@ARCX/ETH@ARCX.FORMULA'])
    }
  })

  it('keeps a fully written code over the same-product preference', () => {
    const perp = instrument('BTCUSDT-PERP.BINANCE', 'BTC', 'perp')
    expect(search('BTCUSDT.P - BTCUSDT', [perp, ...instruments])).toEqual([
      'BTCUSDT-PERP@BINANCE - BTCUSDT@BINANCE.FORMULA',
    ])
  })

  it('reads a native code followed by an operator as a formula', () => {
    expect(parseSymbolQuery('BTC-USDT-SWAP * 100')).toMatchObject({ native: null, text: 'BTC-USDT-SWAP * 100' })
    expect(parseSymbolQuery('BTC-USDT-SWAP - ETH-USDT-SWAP').text).toBe('BTC-USDT-SWAP - ETH-USDT-SWAP')
    expect(parseSymbolQuery('BTC-USDT-SWAP okx')).toMatchObject({ native: 'BTC-USDT-SWAP', text: '' })
  })

  it('reads a plus or minus glued to the next word as an operator', () => {
    for (const text of ['BTC-USDT-SWAP +100', 'BTC-USDT-SWAP +ETH-USDT-SWAP', 'BTC-USDT-SWAP -ETH-USDT-SWAP'])
      expect(parseSymbolQuery(text)).toMatchObject({ native: null, text })
  })

  it('reads a pair followed by an operator as a formula', () => {
    expect(parseSymbolQuery('ETH/BTC * 100').pair).toBeNull()
    expect(parseSymbolQuery('ETH/BTC').pair).toEqual({ base: 'ETH', quote: 'BTC' })
  })

  it('refuses a constant that would be written with an exponent', () => {
    expect(search('BTC * 1000000000000000000000')).toEqual([])
  })

  it('gives nothing when a word is not an exact code', () => {
    expect(search('BTC/DOGE')).toEqual([])
    expect(search('BTC/ET')).toEqual([])
    expect(search('BTC/BTC')).toEqual([])
    expect(search('BTCUSDT')).toEqual([])
    expect(search('BTC-ETH')).toEqual([])
  })
})

describe('formula across trading hours', () => {
  const feed = (times: number[]): Datafeed => ({
    getBars: async ({ end, limit }) =>
      times
        .filter((time) => end === undefined || time <= end)
        .slice(-limit)
        .map((time) => bar(time, 10)),
    subscribeBars: () => () => undefined,
  })
  const request = { symbol: 'A@X/B@X.FORMULA', interval: 'M1', limit: 3, signal: new AbortController().signal }

  it('goes back when the newest pages of the two legs share nothing', async () => {
    const only = formulaFeed((leg) => feed(leg === 'A.X' ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4]))
    expect((await only.getBars(request)).map((item) => item.time)).toEqual([2, 3, 4])
  })

  it('asks the chart to reload when a shown bar can no longer be computed', () => {
    const push = new Map<string, (item: Bar) => void>()
    const live = formulaFeed((leg) => ({
      getBars: async () => [],
      subscribeBars: (_, onBar) => {
        push.set(leg, onBar)
        return () => undefined
      },
    }))
    const got: number[] = []
    let reloads = 0
    live.subscribeBars(
      { symbol: 'A@X/(B@X - 1).FORMULA', interval: 'M1' },
      (item) => got.push(item.close),
      undefined,
      () => reloads++,
    )
    push.get('A.X')!(bar(1, 10))
    push.get('B.X')!(bar(1, 3))
    push.get('B.X')!(bar(1, 1))
    expect(got).toEqual([5])
    expect(reloads).toBe(1)
  })
})
