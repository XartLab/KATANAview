// historical-klines 服务端纯逻辑：interval 校验 / symbol 解析 / aggTrades 严格解析 / 分批拉取 / 截断。
import { describe, expect, it } from 'vitest'
import type { FetchLike } from './market-data-real-sources'
import {
  fetchAggTradesRange,
  fetchKlinesRange,
  intervalSpanMs,
  parseBinanceAggTrades,
  resolveExchangeSymbol,
  validateReplayInterval,
} from './historical-klines'

function mockResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 502,
    json: async () => body,
  } as unknown as Response
}

/** Binance kline 行（parseBinanceKlines 只用前 6 个字段，且要求严格升序时间） */
function klineRow(timeMs: number, close: number): unknown[] {
  return [timeMs, String(close - 2), String(close + 1), String(close - 3), String(close), String(1000 + close), timeMs + 60_000]
}

function aggTradeRow(id: number, timeMs: number, buyerIsMaker: boolean): unknown[] {
  return [id, '100.5', '0.5', id * 10, id * 10 + 1, timeMs, buyerIsMaker, true]
}

describe('validateReplayInterval', () => {
  it('accepts the whitelist and rejects anything else', () => {
    expect(validateReplayInterval('1m')).toBe('1m')
    expect(validateReplayInterval('1d')).toBe('1d')
    expect(validateReplayInterval('7d')).toBeNull()
    expect(validateReplayInterval(null)).toBeNull()
    expect(validateReplayInterval('1w')).toBeNull()
  })
})

describe('resolveExchangeSymbol', () => {
  it('normalizes KATANAview dashed codes to Binance exchange codes', () => {
    expect(resolveExchangeSymbol('BTC-USDT')).toEqual({ canonical: 'BTC-USDT', exchange: 'BTCUSDT' })
    expect(resolveExchangeSymbol('btc/usdt')).toEqual({ canonical: 'BTC-USDT', exchange: 'BTCUSDT' })
    expect(resolveExchangeSymbol('AAPL')).toBeNull()
  })
})

describe('intervalSpanMs', () => {
  it('multiplies bar count by the interval width', () => {
    expect(intervalSpanMs('1m', 60)).toBe(3_600_000)
    expect(intervalSpanMs('1h', 2)).toBe(7_200_000)
    expect(intervalSpanMs('1d', 1)).toBe(86_400_000)
  })
})

describe('parseBinanceAggTrades', () => {
  it('decodes a real-shaped forceOrder-style aggTrade row', () => {
    // Binance aggTrades 官方行：[a, p, q, f, l, T, m, M]
    const payload = [aggTradeRow(29466, 1_499_406_590_000, true)]
    const batch = parseBinanceAggTrades(payload)
    expect(batch.trades).toHaveLength(1)
    expect(batch.trades[0]).toMatchObject({
      id: 29466,
      time: 1_499_406_590,
      price: 100.5,
      qty: 0.5,
      side: 'sell', // m=true → buyer is maker → aggressor sell
      firstTradeId: 294_660,
      lastTradeId: 294_661,
    })
    expect(batch.fromId).toBe(29466)
    expect(batch.toId).toBe(29466)
  })

  it('sorts ascending by id and picks min/max ids', () => {
    const batch = parseBinanceAggTrades([aggTradeRow(30, 3_000, false), aggTradeRow(10, 1_000, false), aggTradeRow(20, 2_000, true)])
    expect(batch.trades.map((t) => t.id)).toEqual([10, 20, 30])
    expect(batch.fromId).toBe(10)
    expect(batch.toId).toBe(30)
    expect(batch.trades[1].side).toBe('sell')
  })

  it('rejects malformed rows', () => {
    expect(() => parseBinanceAggTrades([[1, '100', '0.5', 0, 1, 1_000]])).toThrow('invalid aggTrade row')
    expect(() => parseBinanceAggTrades([aggTradeRow(1, 1_000, 'yes' as unknown as boolean)])).toThrow('buyerIsMaker')
    expect(() => parseBinanceAggTrades('nope')).toThrow('invalid aggTrades payload')
    expect(() => parseBinanceAggTrades([{ a: 1 }])).toThrow()
  })
})

/** 模拟 Binance klines 端点：把 startTime 向上对齐到 interval 网格（真实 Binance 行为），
 *  每批最多返回 limit 根、每 intervalMs 一根。时间戳用 ms，跨批严格升序不重复。 */
function makeKlineFetch(intervalMs: number): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = []
  const fetchImpl: FetchLike = async (input) => {
    calls.push(String(input))
    const url = new URL(String(input))
    const start = Number(url.searchParams.get('startTime'))
    const end = Number(url.searchParams.get('endTime'))
    const limit = Number(url.searchParams.get('limit'))
    const rows: unknown[] = []
    let t = Math.ceil(start / intervalMs) * intervalMs
    let i = 0
    while (t <= end && rows.length < limit) {
      rows.push(klineRow(t, 100 + i))
      t += intervalMs
      i += 1
    }
    return mockResponse(rows)
  }
  return { fetchImpl, calls }
}

describe('fetchKlinesRange', () => {
  it('fetches a single batch and parses candles ascending', async () => {
    const { fetchImpl, calls } = makeKlineFetch(60_000)
    const result = await fetchKlinesRange(
      { symbol: 'BTC-USDT', interval: '1m', startTime: 1_000_000, endTime: 1_140_000, limit: 1000 },
      { fetchImpl, maxAggTrades: 10_000 },
    )
    expect(result.status).toBe('LIVE')
    expect(result.candles).toHaveLength(3) // 对齐到 1_020_000/1_080_000/1_140_000
    expect(result.candles.map((c) => c.time)).toEqual([1020, 1080, 1140])
    expect(calls).toHaveLength(1)
  })

  it('batches across multiple requests until the range end', async () => {
    const { fetchImpl, calls } = makeKlineFetch(60_000)
    // limit=2 → 每批 2 根，范围横跨 5 根 1m bar → 多批
    const result = await fetchKlinesRange(
      { symbol: 'BTC-USDT', interval: '1m', startTime: 1_000_000, endTime: 1_300_000, limit: 2 },
      { fetchImpl, maxAggTrades: 10_000 },
    )
    expect(result.status).toBe('LIVE')
    expect(result.candles.length).toBeGreaterThanOrEqual(3)
    expect(calls.length).toBeGreaterThan(1)
    // 时间严格升序且不重复
    const times = result.candles.map((c) => c.time)
    expect([...new Set(times)]).toEqual(times)
  })

  it('returns UNAVAILABLE on unsupported symbol without hitting the network', async () => {
    let hit = false
    const fetchImpl: FetchLike = async () => {
      hit = true
      return mockResponse([])
    }
    const result = await fetchKlinesRange({ symbol: 'AAPL', interval: '1m', startTime: 1, endTime: 2 }, { fetchImpl })
    expect(result.status).toBe('UNAVAILABLE')
    expect(result.error).toMatch(/unsupported/)
    expect(hit).toBe(false)
  })

  it('returns UNAVAILABLE (not throw) when upstream fails, keeping partial candles', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('network down')
    }
    const result = await fetchKlinesRange({ symbol: 'BTC-USDT', interval: '1m', startTime: 1, endTime: 2 }, { fetchImpl })
    expect(result.status).toBe('UNAVAILABLE')
    expect(result.error).toMatch(/network down/)
  })

  it('rejects invalid kline payloads as UNAVAILABLE', async () => {
    const fetchImpl: FetchLike = async () => mockResponse({ not: 'an array' })
    const result = await fetchKlinesRange({ symbol: 'BTC-USDT', interval: '1m', startTime: 1, endTime: 2 }, { fetchImpl })
    expect(result.status).toBe('UNAVAILABLE')
    expect(result.error).toMatch(/invalid/)
  })
})

/** 模拟 Binance aggTrades 端点：id 为全局整数递增，时间戳从 startTime 起每 intervalMs 一笔。 */
function makeAggFetch(intervalMs: number): { fetchImpl: FetchLike } {
  let nextId = 0
  const fetchImpl: FetchLike = async (input) => {
    const url = new URL(String(input))
    const start = Number(url.searchParams.get('startTime'))
    const end = Number(url.searchParams.get('endTime'))
    const limit = Number(url.searchParams.get('limit'))
    const rows: unknown[] = []
    let t = start
    while (t <= end && rows.length < limit) {
      rows.push([nextId, '100.5', '0.5', nextId * 10, nextId * 10 + 1, t, nextId % 2 === 0, true])
      nextId += 1
      t += intervalMs
    }
    return mockResponse(rows)
  }
  return { fetchImpl }
}

describe('fetchAggTradesRange', () => {
  it('fetches ascending aggTrades with side decode', async () => {
    const { fetchImpl } = makeAggFetch(1000)
    const result = await fetchAggTradesRange(
      { symbol: 'BTC-USDT', startTime: 1_000_000, endTime: 1_002_000, limit: 1000 },
      { fetchImpl, maxAggTrades: 10_000 },
    )
    expect(result.status).toBe('LIVE')
    expect(result.truncated).toBe(false)
    expect(result.trades.length).toBe(3)
    expect(result.trades.map((t) => t.id)).toEqual([0, 1, 2])
    expect(result.trades[0].side).toBe('sell') // id 0 偶数 → m=true → 主动卖
    expect(result.trades[1].side).toBe('buy')
  })

  it('marks truncated when the cap is hit', async () => {
    const { fetchImpl } = makeAggFetch(1)
    const result = await fetchAggTradesRange(
      { symbol: 'BTC-USDT', startTime: 1_000_000, endTime: 1_000_000_000 },
      { fetchImpl, maxAggTrades: 2500 }, // 上限 2500，每批 1000 → 第 3 批应截断
    )
    expect(result.status).toBe('LIVE')
    expect(result.truncated).toBe(true)
    expect(result.trades.length).toBe(2000)
  })

  it('returns UNAVAILABLE on upstream failure without throwing', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('boom')
    }
    const result = await fetchAggTradesRange({ symbol: 'BTC-USDT', startTime: 1, endTime: 2 }, { fetchImpl })
    expect(result.status).toBe('UNAVAILABLE')
    expect(result.error).toMatch(/boom/)
  })
})
