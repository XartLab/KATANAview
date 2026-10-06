import type { Datafeed } from '@katanaview/chart'
import { createSimFeed, loadSimDirectory, parseSymbolRef, type Instrument, type Quote24h } from '@katanaview/market'
import { useEffect, useSyncExternalStore } from 'react'

// 应用里的数据源：连接窗里能开关的只读行情（决策记录 0009）。
// - 正式行情走我们自己的后端，还没接；正式构建里一个数据源都没有，面板显示空态。
// - 模拟市场只给开发与测试：开发服务器里有；打包后的浏览器验证用 VITE_SIM_MARKET=on 构建打开。
//   正式构建里这个常量是 false，模拟市场的代码整块被摇掉。

const SIM_MARKET = import.meta.env.DEV || import.meta.env.VITE_SIM_MARKET === 'on'

type DataSource = {
  id: string
  venue: string
  name: string
  scope: string
  note: string
  feed: () => Datafeed
  directory: () => Promise<{ instruments: Instrument[]; quotes: Map<string, Quote24h> }>
}

let simFeed: Datafeed | null = null

export const DATA_SOURCES: readonly DataSource[] = SIM_MARKET
  ? [{
      id: 'sim', venue: 'sim', name: '模拟行情', scope: '开发与测试',
      note: '确定性的模拟市场，不是真实行情；正式构建里没有',
      feed: () => simFeed ??= createSimFeed(),
      directory: async () => loadSimDirectory(),
    }]
  : []

export const DATA_SOURCE_IDS: readonly string[] = DATA_SOURCES.map((source) => source.id)

const connectedSources = (connections: readonly string[]) => DATA_SOURCES.filter((source) => connections.includes(source.id))

/** 有没有连上任何数据源。 */
export const anyConnected = (connections: readonly string[]): boolean => connectedSources(connections).length > 0

/** 品种对应的数据源；没连接返回 null。 */
export function feedFor(ref: string, connections: readonly string[]): Datafeed | null {
  const venue = parseSymbolRef(ref).venue?.id
  return connectedSources(connections).find((source) => source.venue === venue)?.feed() ?? null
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
