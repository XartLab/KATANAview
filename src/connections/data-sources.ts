import type { Datafeed } from '@katanaview/chart'
import type { Instrument, Quote24h } from '@katanaview/market'
import { useEffect, useSyncExternalStore } from 'react'
import { connectedSources, sourceFor } from './sources'

// 主线程上的数据源与品种目录（React 用）。数据源清单本身在 sources.ts，画图 Worker 也读它。

export { DATA_SOURCES, DATA_SOURCE_IDS } from './sources'

/** 有没有连上任何数据源。 */
export const anyConnected = (connections: readonly string[]): boolean => connectedSources(connections).length > 0

/** 品种对应的数据源；没连接返回 null。 */
export function feedFor(ref: string, connections: readonly string[]): Datafeed | null {
  return sourceFor(ref, connections)?.feed() ?? null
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

// 品种目录全局只拉一份（所有已连接数据源合在一起），一分钟内重复打开不重拉；拉失败保留上次的结果。
let directory: DirectoryState = { status: 'idle', refreshing: false, instruments: [], quotes: new Map(), byRef: new Map(), loadedAt: 0 }
let loadedFor = ''
const listeners = new Set<() => void>()
const publish = (next: DirectoryState) => { directory = next; for (const listener of listeners) listener() }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function loadDirectory(connections: readonly string[], force = false) {
  const sources = connectedSources(connections)
  const key = sources.map((source) => source.id).join(',')
  if (directory.status === 'loading' || directory.refreshing) return
  if (!force && key === loadedFor && directory.status === 'ready' && Date.now() - directory.loadedAt < 60_000) return
  const hadData = directory.instruments.length > 0 && key === loadedFor
  publish({ ...directory, status: hadData ? 'ready' : 'loading', refreshing: hadData, message: undefined })
  Promise.all(sources.map((source) => source.directory()))
    .then((parts) => {
      const instruments = parts.flatMap((part) => part.instruments)
      const quotes = new Map(parts.flatMap((part) => [...part.quotes]))
      loadedFor = key
      publish({ status: 'ready', refreshing: false, instruments, quotes, byRef: new Map(instruments.map((item) => [item.ref, item])), loadedAt: Date.now() })
    })
    .catch((error: unknown) => publish({ ...directory, status: hadData ? 'ready' : 'error', refreshing: false, message: error instanceof Error ? error.message : String(error) }))
}

/** 连上时返回目录（自动拉取），没连返回 null。 */
export function useDirectory(connections: readonly string[]): DirectoryState | null {
  const state = useSyncExternalStore(subscribe, () => directory)
  const connected = anyConnected(connections)
  const key = connections.join(',')
  useEffect(() => { if (connected) loadDirectory(connections) }, [connected, key])
  return connected ? state : null
}
