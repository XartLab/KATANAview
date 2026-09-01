import {
  BINANCE_USDS_M_SOURCE,
  createBinanceFuturesQuoteSource,
  normalizeCryptoSymbol,
  type BinanceFuturesQuoteSource,
  type BinanceQuoteSourceOptions,
  type MarketDataResult,
  type OkxQuoteSource,
} from './market-data-real-sources'

export type MarketDataGateway = {
  getQuote: (symbol: string) => MarketDataResult
  fetchQuote: (symbol: string) => Promise<MarketDataResult>
  clear: () => void
}
export type MarketDataGatewayOptions = BinanceQuoteSourceOptions & {
  source?: BinanceFuturesQuoteSource | OkxQuoteSource
}

function emptyResult(symbol: string): MarketDataResult {
  return {
    source: BINANCE_USDS_M_SOURCE,
    status: 'EMPTY',
    symbol: normalizeCryptoSymbol(symbol) ?? symbol.trim().toUpperCase(),
    quote: null,
    lastUpdated: null,
  }
}

/**
 * Quote-only gateway. It owns a last-good cache solely to expose STALE on an
 * upstream failure; it never fabricates a quote or falls back to fixtures.
 */
export function createMarketDataGateway(options: MarketDataGatewayOptions = {}): MarketDataGateway {
  const source = options.source ?? createBinanceFuturesQuoteSource(options)
  const cache = new Map<string, MarketDataResult>()

  return {
    getQuote(symbol: string): MarketDataResult {
      const canonical = normalizeCryptoSymbol(symbol)
      if (!canonical) {
        return {
          source: BINANCE_USDS_M_SOURCE,
          status: 'UNSUPPORTED',
          symbol: symbol.trim().toUpperCase(),
          quote: null,
          lastUpdated: null,
        }
      }
      return cache.get(canonical) ?? emptyResult(canonical)
    },

    async fetchQuote(symbol: string): Promise<MarketDataResult> {
      const canonical = normalizeCryptoSymbol(symbol)
      if (!canonical) {
        return {
          source: BINANCE_USDS_M_SOURCE,
          status: 'UNSUPPORTED',
          symbol: symbol.trim().toUpperCase(),
          quote: null,
          lastUpdated: null,
        }
      }

      const fetched = await source.fetchQuote(canonical)
      if (fetched.status === 'LIVE' && fetched.quote) {
        cache.set(canonical, fetched)
        return fetched
      }
      const previous = cache.get(canonical)
      if (previous?.quote && previous.lastUpdated !== null && fetched.status === 'ERROR') {
        return {
          ...fetched,
          status: 'STALE',
          quote: previous.quote,
          lastUpdated: previous.lastUpdated,
        }
      }
      return fetched
    },

    clear(): void {
      cache.clear()
    },
  }
}
