'use client'

import { useEffect, useState } from 'react'
import {
  createMarketDataGateway,
  type MarketDataGateway,
} from './market-data-gateway'
import {
  BINANCE_USDS_M_SOURCE,
  normalizeCryptoSymbol,
  type MarketDataResult,
} from './market-data-real-sources'

const DEFAULT_POLL_MS = 10_000

function initialResult(symbol: string): MarketDataResult {
  const canonical = normalizeCryptoSymbol(symbol)
  return {
    source: BINANCE_USDS_M_SOURCE,
    status: canonical ? 'EMPTY' : 'UNSUPPORTED',
    symbol: canonical ?? symbol.trim().toUpperCase(),
    quote: null,
    lastUpdated: null,
  }
}

/** Browser-only, public Binance quote polling with no fixture fallback. */
export function useBinanceQuote(symbol: string, pollMs = DEFAULT_POLL_MS): MarketDataResult {
  const [result, setResult] = useState<MarketDataResult>(() => initialResult(symbol))

  useEffect(() => {
    const canonical = normalizeCryptoSymbol(symbol)
    if (!canonical) {
      setResult(initialResult(symbol))
      return
    }

    const gateway: MarketDataGateway = createMarketDataGateway()
    let cancelled = false
    const poll = async () => {
      const next = await gateway.fetchQuote(canonical)
      if (!cancelled) setResult(next)
    }

    setResult(initialResult(canonical))
    void poll()
    const timer = setInterval(() => void poll(), Math.max(1_000, Math.floor(pollMs)))
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [pollMs, symbol])

  return result
}
