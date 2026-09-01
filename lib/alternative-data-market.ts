import type { Candle, Timeframe } from './market-data'
import { normalizeCryptoSymbol, toBinanceSymbol, type FetchLike } from './market-data-real-sources'

export const BINANCE_KLINES_REST_URL = 'https://fapi.binance.com/fapi/v1/klines'
export const BINANCE_KLINES_PROVIDER = 'binance-usds-m-futures'
export const BINANCE_KLINES_DATASET = 'futures-klines'

type KlineErrorCode = 'HTTP_ERROR' | 'NETWORK_ERROR' | 'TIMEOUT' | 'INVALID_PAYLOAD' | 'UNSUPPORTED'
export type BinanceKlineError = { code: KlineErrorCode; message: string }
export type BinanceKlineStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE'
export type BinanceKlineResult = {
  status: BinanceKlineStatus
  candles: readonly Candle[]
  provider: typeof BINANCE_KLINES_PROVIDER
  dataset: typeof BINANCE_KLINES_DATASET
  observedAt: string
  sequence: number
  cursor: string
  freshnessSec: number
  asOf: string
  error?: BinanceKlineError
}

export type BinanceKlineSourceOptions = {
  fetchImpl?: FetchLike
  endpoint?: string
  timeoutMs?: number
  now?: () => number
}

const INTERVALS: Record<Timeframe, { interval: string; limit: number }> = {
  '1D': { interval: '5m', limit: 120 },
  '5D': { interval: '30m', limit: 150 },
  '1M': { interval: '1d', limit: 132 },
  '1Y': { interval: '1d', limit: 156 },
}

function numberAt(value: unknown, label: string, positive = false): number {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`${label} is invalid`)
  const output = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(output) || (positive && output <= 0)) throw new Error(`${label} is invalid`)
  return output
}

/** Strictly maps Binance futures kline rows to KATANAview's canonical candle shape. */
export function parseBinanceKlines(payload: unknown, requestedSymbol: string): Candle[] {
  if (!Array.isArray(payload)) throw new Error('invalid klines payload')
  const exchangeSymbol = toBinanceSymbol(requestedSymbol)
  if (!exchangeSymbol) throw new Error('unsupported kline symbol')
  let previousTime = -1
  const candles = payload.map((row, index) => {
    if (!Array.isArray(row) || row.length < 6) throw new Error(`invalid kline row ${index}`)
    const timeMs = numberAt(row[0], `kline[${index}].openTime`, true)
    const open = numberAt(row[1], `kline[${index}].open`, true)
    const high = numberAt(row[2], `kline[${index}].high`, true)
    const low = numberAt(row[3], `kline[${index}].low`, true)
    const close = numberAt(row[4], `kline[${index}].close`, true)
    const volume = numberAt(row[5], `kline[${index}].volume`)
    if (volume < 0 || high < Math.max(open, close) || low > Math.min(open, close) || low <= 0 || high <= 0) throw new Error(`invalid kline bounds ${index}`)
    const time = Math.floor(timeMs / 1000)
    if (time <= previousTime) throw new Error('klines are not strictly ascending')
    previousTime = time
    return { time, open, high, low, close, volume }
  })
  if (candles.length === 0) throw new Error(`empty klines response for ${exchangeSymbol}`)
  return candles
}

function unavailable(asOf: string, error: BinanceKlineError, stale?: BinanceKlineResult, now = Date.now()): BinanceKlineResult {
  if (stale) {
    const age = Math.max(0, Math.floor((now - Date.parse(stale.observedAt)) / 1000))
    return { ...stale, status: 'STALE', freshnessSec: age, error }
  }
  const observedAt = new Date(now).toISOString()
  return { status: 'UNAVAILABLE', candles: [], provider: BINANCE_KLINES_PROVIDER, dataset: BINANCE_KLINES_DATASET, observedAt, sequence: 0, cursor: `${BINANCE_KLINES_PROVIDER}:unavailable`, freshnessSec: 0, asOf, error }
}

export type BinanceKlineSource = {
  fetchCandles: (input: { symbol: string; timeframe: Timeframe; asOf: string }) => Promise<BinanceKlineResult>
}

/** Public, read-only Binance futures OHLC source. It never fabricates candles after an upstream failure. */
export function createBinanceKlineSource(options: BinanceKlineSourceOptions = {}): BinanceKlineSource {
  const fetchImpl = options.fetchImpl ?? fetch
  const endpoint = options.endpoint ?? BINANCE_KLINES_REST_URL
  const timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? 5000))
  const now = options.now ?? Date.now
  const cache = new Map<string, BinanceKlineResult>()

  return {
    async fetchCandles(input: { symbol: string; timeframe: Timeframe; asOf: string }): Promise<BinanceKlineResult> {
      const canonical = normalizeCryptoSymbol(input.symbol)
      if (!canonical) return unavailable(input.asOf, { code: 'UNSUPPORTED', message: 'Binance kline symbol is unsupported' }, undefined, now())
      const exchangeSymbol = toBinanceSymbol(canonical)!
      const { interval, limit } = INTERVALS[input.timeframe]
      const url = `${endpoint}?symbol=${encodeURIComponent(exchangeSymbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}&endTime=${encodeURIComponent(String(Date.parse(input.asOf)))}`
      const controller = new AbortController()
      let timedOut = false
      const cacheKey = `${canonical}:${input.timeframe}:${input.asOf}`
      let timer!: ReturnType<typeof setTimeout>
      const timeoutSignal = new Promise<Response>((_, reject) => {
        timer = setTimeout(() => { timedOut = true; controller.abort(); reject(new Error('request timeout')) }, timeoutMs)
      })
      try {
        const response = await Promise.race([fetchImpl(url, { method: 'GET', headers: { accept: 'application/json' }, cache: 'no-store', signal: controller.signal }), timeoutSignal])
        if (!response.ok) return unavailable(input.asOf, { code: 'HTTP_ERROR', message: `Binance kline request failed (HTTP ${response.status})` }, cache.get(cacheKey), now())
        let payload: unknown
        try { payload = await response.json() } catch { return unavailable(input.asOf, { code: 'INVALID_PAYLOAD', message: 'Binance returned an invalid kline payload' }, cache.get(cacheKey), now()) }
        let candles: Candle[]
        try { candles = parseBinanceKlines(payload, canonical) } catch { return unavailable(input.asOf, { code: 'INVALID_PAYLOAD', message: 'Binance returned an invalid kline payload' }, cache.get(cacheKey), now()) }
        const observedAt = new Date(now()).toISOString()
        const last = candles[candles.length - 1]
        const result: BinanceKlineResult = { status: 'LIVE', candles, provider: BINANCE_KLINES_PROVIDER, dataset: BINANCE_KLINES_DATASET, observedAt, sequence: last.time, cursor: `${BINANCE_KLINES_PROVIDER}:${exchangeSymbol}:${last.time}`, freshnessSec: Math.max(0, Math.floor((now() - last.time * 1000) / 1000)), asOf: input.asOf }
        cache.set(cacheKey, result)
        return result
      } catch {
        return unavailable(input.asOf, { code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR', message: timedOut ? 'Binance kline request timed out' : 'Binance kline request failed' }, cache.get(cacheKey), now())
      } finally { clearTimeout(timer) }
    },
  }
}

