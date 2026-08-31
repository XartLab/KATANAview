import type { Quote } from './market-data'

export const BINANCE_USDS_M_REST_URL = 'https://fapi.binance.com/fapi/v1/ticker/24hr'
export const BINANCE_USDS_M_SOURCE = 'binance-usds-m-futures' as const

/** A deliberately small, explicit allowlist for the crypto universe exposed by this lane. */
export const BINANCE_USDS_M_BASES = [
  'BTC',
  'ETH',
  'SOL',
  'BNB',
  'DOGE',
  'XRP',
  'ADA',
  'AVAX',
  'DOT',
  'LINK',
  'LTC',
  'MATIC',
] as const

export type QuoteStatus = 'LIVE' | 'STALE' | 'EMPTY' | 'ERROR' | 'UNSUPPORTED'

export type QuoteError = {
  code: 'HTTP_ERROR' | 'NETWORK_ERROR' | 'TIMEOUT' | 'INVALID_PAYLOAD'
  message: string
}

export type MarketDataResult = {
  source: typeof BINANCE_USDS_M_SOURCE
  status: QuoteStatus
  symbol: string
  quote: Quote | null
  lastUpdated: number | null
  error?: QuoteError
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export type BinanceQuoteSourceOptions = {
  fetchImpl?: FetchLike
  endpoint?: string
  timeoutMs?: number
  now?: () => number
}

const SUPPORTED_BASES: Record<string, true> = {
  BTC: true,
  ETH: true,
  SOL: true,
  BNB: true,
  DOGE: true,
  XRP: true,
  ADA: true,
  AVAX: true,
  DOT: true,
  LINK: true,
  LTC: true,
  MATIC: true,
}

function baseFromInput(value: string): string | null {
  const normalized = value.trim().toUpperCase().replace(/\s+/g, '').replace(/[\/_]/g, '-')
  if (!normalized) return null
  if (/^[A-Z0-9]+$/.test(normalized) && SUPPORTED_BASES[normalized] === true) return normalized

  const compact = normalized.match(/^([A-Z0-9]+)USDT$/)
  if (compact && SUPPORTED_BASES[compact[1]] === true) return compact[1]

  const match = normalized.match(/^([A-Z0-9]+)-USDT$/)
  if (!match || SUPPORTED_BASES[match[1]] !== true) return null
  return match[1]
}

/** Converts KATANAview's dashed code and Binance's compact code to one canonical code. */
export function normalizeCryptoSymbol(value: string): string | null {
  if (typeof value !== 'string') return null
  const base = baseFromInput(value)
  return base ? `${base}-USDT` : null
}

/** Returns the exchange code required by Binance USDS-M REST/WebSocket endpoints. */
export function toBinanceSymbol(value: string): string | null {
  const canonical = normalizeCryptoSymbol(value)
  return canonical ? canonical.replace('-', '') : null
}

export const normalizeBinanceSymbol = toBinanceSymbol

function result(
  symbol: string,
  status: QuoteStatus,
  quote: Quote | null = null,
  lastUpdated: number | null = null,
  error?: QuoteError,
): MarketDataResult {
  return error ? { source: BINANCE_USDS_M_SOURCE, status, symbol, quote, lastUpdated, error } : { source: BINANCE_USDS_M_SOURCE, status, symbol, quote, lastUpdated }
}

function numberField(payload: Record<string, unknown>, key: string, options: { positive?: boolean } = {}): number | null {
  const raw = payload[key]
  if (typeof raw !== 'number' && typeof raw !== 'string') return null
  if (typeof raw === 'string' && raw.trim() === '') return null
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(value) || (options.positive && value <= 0)) return null
  return value
}

/** Strictly validates the public Binance 24h ticker shape and converts it to Quote. */
export function parseBinanceTicker(payload: unknown, requestedSymbol: string): Quote {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('invalid ticker payload')
  }
  const body = payload as Record<string, unknown>
  if (typeof body.symbol !== 'string' || body.symbol.toUpperCase() !== requestedSymbol) {
    throw new Error('ticker symbol mismatch')
  }

  const lastPrice = numberField(body, 'lastPrice', { positive: true })
  const priceChange = numberField(body, 'priceChange')
  const open = numberField(body, 'openPrice', { positive: true })
  const high = numberField(body, 'highPrice', { positive: true })
  const low = numberField(body, 'lowPrice', { positive: true })
  const volume = numberField(body, 'volume')
  if (lastPrice === null || priceChange === null || open === null || high === null || low === null || volume === null || volume < 0) {
    throw new Error('invalid ticker numeric field')
  }

  const prevClose = lastPrice - priceChange
  if (!Number.isFinite(prevClose) || prevClose <= 0) throw new Error('invalid derived previous close')

  const canonical = normalizeCryptoSymbol(requestedSymbol)
  if (!canonical) throw new Error('unsupported ticker symbol')
  const base = canonical.slice(0, -5)
  return {
    symbol: canonical,
    name: `${base} 永续`,
    market: 'PERP',
    price: lastPrice,
    prevClose,
    open,
    high,
    low,
    volume,
    universe: 'crypto',
  }
}

function failure(symbol: string, code: QuoteError['code'], message: string): MarketDataResult {
  return result(symbol, 'ERROR', null, null, { code, message })
}

export type BinanceFuturesQuoteSource = {
  fetchQuote: (input: string) => Promise<MarketDataResult>
}

export function createBinanceFuturesQuoteSource(options: BinanceQuoteSourceOptions = {}): BinanceFuturesQuoteSource {
  const fetchImpl = options.fetchImpl ?? fetch
  const endpoint = options.endpoint ?? BINANCE_USDS_M_REST_URL
  const timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? 5000))
  const now = options.now ?? Date.now

  return {
    async fetchQuote(input: string): Promise<MarketDataResult> {
      const canonical = normalizeCryptoSymbol(input)
      if (!canonical) return result(input.trim().toUpperCase(), 'UNSUPPORTED')
      const exchangeSymbol = canonical.replace('-', '')
      const url = `${endpoint}?symbol=${encodeURIComponent(exchangeSymbol)}`
      const controller = new AbortController()
      let timedOut = false
      let timer!: ReturnType<typeof setTimeout>
      const timeoutSignal = new Promise<Response>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          controller.abort()
          reject(new Error('request timeout'))
        }, timeoutMs)
      })
      try {
        const response = await Promise.race([
          fetchImpl(url, {
            method: 'GET',
            headers: { accept: 'application/json' },
            cache: 'no-store',
            signal: controller.signal,
          }),
          timeoutSignal,
        ])
        if (!response.ok) return failure(canonical, 'HTTP_ERROR', `Binance quote request failed (HTTP ${response.status})`)
        let payload: unknown
        try {
          payload = await response.json()
        } catch {
          return failure(canonical, 'INVALID_PAYLOAD', 'Binance returned an invalid quote payload')
        }
        if (payload === null || (Array.isArray(payload) && payload.length === 0)) {
          return result(canonical, 'EMPTY')
        }
        try {
          const quote = parseBinanceTicker(payload, exchangeSymbol)
          return result(canonical, 'LIVE', quote, now())
        } catch {
          return failure(canonical, 'INVALID_PAYLOAD', 'Binance returned an invalid quote payload')
        }
      } catch {
        return failure(canonical, timedOut ? 'TIMEOUT' : 'NETWORK_ERROR', timedOut ? 'Binance quote request timed out' : 'Binance quote request failed')
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

