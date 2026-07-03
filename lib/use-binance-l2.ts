/**
 * useBinanceL2  —  Binance USDS-M Futures partial book depth stream
 *
 * Connects to wss://fstream.binance.com/ws/<symbol>usdt@depth20@100ms
 * for recognised crypto tickers (BTC, ETH, SOL, BNB, DOGE, XRP, ADA, AVAX, DOT, LINK).
 * All other symbols (equities, indices) return null — the DOM panel falls
 * back to simulated data automatically.
 *
 * Shape: { bids: [price, qty][], asks: [price, qty][], live: true }
 * bids[0] = best bid (highest), asks[0] = best ask (lowest)
 */
'use client'

import { useEffect, useRef, useState } from 'react'

// Symbols that map cleanly to Binance USDT perpetual futures
const CRYPTO_MAP: Record<string, string> = {
  BTC: 'btcusdt', BTCUSDT: 'btcusdt',
  ETH: 'ethusdt', ETHUSDT: 'ethusdt',
  SOL: 'solusdt', SOLUSDT: 'solusdt',
  BNB: 'bnbusdt', BNBUSDT: 'bnbusdt',
  DOGE: 'dogeusdt', DOGEUSDT: 'dogeusdt',
  XRP: 'xrpusdt',  XRPUSDT: 'xrpusdt',
  ADA: 'adausdt',  ADAUSDT: 'adausdt',
  AVAX: 'avaxusdt', AVAXUSDT: 'avaxusdt',
  DOT: 'dotusdt',  DOTUSDT: 'dotusdt',
  LINK: 'linkusdt', LINKUSDT: 'linkusdt',
  LTC: 'ltcusdt',  LTCUSDT: 'ltcusdt',
  MATIC: 'maticusdt', MATICUSDT: 'maticusdt',
}

export type L2Snapshot = {
  bids: [number, number][]   // [price, qty] best-bid first
  asks: [number, number][]   // [price, qty] best-ask first
  live: true
}

function parseLevels(raw: [string, string][]): [number, number][] {
  return raw.map(([p, q]) => [parseFloat(p), parseFloat(q)])
}

export function useBinanceL2(symbol: string, levels = 20): L2Snapshot | null {
  const binanceSymbol = CRYPTO_MAP[symbol.toUpperCase()] ?? null
  const [snapshot, setSnapshot] = useState<L2Snapshot | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const prevSymbolRef = useRef<string | null>(null)

  useEffect(() => {
    // Close previous connection when symbol changes
    if (wsRef.current) {
      wsRef.current.onmessage = null
      wsRef.current.onclose = null
      wsRef.current.close()
      wsRef.current = null
    }

    if (!binanceSymbol) {
      setSnapshot(null)
      prevSymbolRef.current = null
      return
    }

    if (prevSymbolRef.current === binanceSymbol) return
    prevSymbolRef.current = binanceSymbol

    setSnapshot(null)

    const url = `wss://fstream.binance.com/ws/${binanceSymbol}@depth${levels}@100ms`
    let ws: WebSocket
    let retryTimeout: ReturnType<typeof setTimeout>
    let destroyed = false

    const connect = () => {
      if (destroyed) return
      ws = new WebSocket(url)
      wsRef.current = ws

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string)
          if (!msg.b || !msg.a) return
          setSnapshot({
            bids: parseLevels(msg.b).sort((a, b) => b[0] - a[0]),
            asks: parseLevels(msg.a).sort((a, b) => a[0] - b[0]),
            live: true,
          })
        } catch {
          // ignore parse errors
        }
      }

      ws.onerror = () => {
        ws.close()
      }

      ws.onclose = () => {
        if (!destroyed) {
          retryTimeout = setTimeout(connect, 3000)
        }
      }
    }

    connect()

    return () => {
      destroyed = true
      clearTimeout(retryTimeout)
      if (wsRef.current) {
        wsRef.current.onmessage = null
        wsRef.current.onclose = null
        wsRef.current.close()
        wsRef.current = null
      }
    }
  }, [binanceSymbol, levels])

  return snapshot
}
