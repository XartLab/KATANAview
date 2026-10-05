import type { Datafeed } from '@katanaview/chart'
import { createBinanceFeed, loadBinanceDirectory, parseSymbolRef, type Instrument, type Quote24h } from '@katanaview/market'
import { useEffect, useSyncExternalStore } from 'react'

// 应用里的数据源：连接窗里能开关的只读行情。现在只有币安公开行情（现货 + U 本位永续，不需要账号）。
// 品种目录全局只拉一份，一分钟内重复打开不重拉；拉失败保留上次的结果。

export const DATA_SOURCES = [
  { id: 'binance-public', venue: 'binance', name: '币安公开行情', scope: '现货 · U 本位永续', note: '只读行情，不需要账号，不能下单' },
] as const

let binanceFeed: Datafeed | null = null

/** 品种对应的数据源；没连接返回 null。 */
export function feedFor(ref: string, connections: readonly string[]): Datafeed | null {
  if (parseSymbolRef(ref).venue?.id === 'binance' && connections.includes('binance-public')) return binanceFeed ??= createBinanceFeed()
  return null
}

export type DirectoryState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  refreshing: boolean
  instruments: Instrument[]
  quotes: Map<string, Quote24h>
  byRef: Map<string, Instrument>
  message?: string
  loadedAt: number
}

let directory: DirectoryState = { status: 'idle', refreshing: false, instruments: [], quotes: new Map(), byRef: new Map(), loadedAt: 0 }
const listeners = new Set<() => void>()
const publish = (next: DirectoryState) => { directory = next; for (const listener of listeners) listener() }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function loadDirectory(force = false) {
  if (directory.status === 'loading' || directory.refreshing) return
  if (!force && directory.status === 'ready' && Date.now() - directory.loadedAt < 60_000) return
  const hadData = directory.instruments.length > 0
  publish({ ...directory, status: hadData ? 'ready' : 'loading', refreshing: hadData, message: undefined })
  loadBinanceDirectory()
    .then(({ instruments, quotes }) => publish({ status: 'ready', refreshing: false, instruments, quotes, byRef: new Map(instruments.map((item) => [item.ref, item])), loadedAt: Date.now() }))
    .catch((error: unknown) => publish({ ...directory, status: hadData ? 'ready' : 'error', refreshing: false, message: error instanceof Error ? error.message : String(error) }))
}

/** 连上时返回目录（自动拉取），没连返回 null。 */
export function useDirectory(connected: boolean): DirectoryState | null {
  const state = useSyncExternalStore(subscribe, () => directory)
  useEffect(() => { if (connected) loadDirectory() }, [connected])
  return connected ? state : null
}
