import type { Datafeed } from '@katanaview/chart'
import { parseSymbolRef, type Instrument, type Quote24h } from '@katanaview/market'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { connectedSources, sourceFor, type DataSource } from './sources'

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
  /** 这份目录是从哪些数据源拉的（数据源 id）；拉失败时还是上次拉到的那些。 */
  sources: readonly string[]
  message?: string
  loadedAt: number
}

// 品种目录全局只拉一份（所有已连接数据源合在一起），一分钟内重复打开不重拉；拉失败保留上次的结果。
let directory: DirectoryState = { status: 'idle', refreshing: false, instruments: [], quotes: new Map(), byRef: new Map(), sources: [], loadedAt: 0 }
const listeners = new Set<() => void>()
const publish = (next: DirectoryState) => { directory = next; for (const listener of listeners) listener() }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function loadDirectory(connections: readonly string[], force = false) {
  const sources = connectedSources(connections)
  const ids = sources.map((source) => source.id)
  const same = ids.join(',') === directory.sources.join(',')
  if (directory.status === 'loading' || directory.refreshing) return
  if (!force && same && directory.status === 'ready' && Date.now() - directory.loadedAt < 60_000) return
  const hadData = directory.instruments.length > 0 && same
  publish({ ...directory, status: hadData ? 'ready' : 'loading', refreshing: hadData, message: undefined })
  Promise.all(sources.map((source) => source.directory()))
    .then((parts) => {
      const instruments = parts.flatMap((part) => part.instruments)
      const quotes = new Map(parts.flatMap((part) => [...part.quotes]))
      publish({ status: 'ready', refreshing: false, instruments, quotes, byRef: new Map(instruments.map((item) => [item.ref, item])), sources: ids, loadedAt: Date.now() })
    })
    .catch((error: unknown) => publish({ ...directory, status: hadData ? 'ready' : 'error', refreshing: false, message: error instanceof Error ? error.message : String(error) }))
}

/**
 * 在目录里找品种：有就返回它；目录已经从这个品种的数据源拉到了、却没有这个代码时返回 'missing'（代码写错、已下架）；
 * 还不知道（目录没到、拉失败、拉的不是这个数据源）时返回 null。
 */
export function lookupInstrument(state: DirectoryState, ref: string, source: string): Instrument | 'missing' | null {
  const instrument = state.byRef.get(ref)
  if (instrument) return instrument
  return state.status === 'ready' && state.sources.includes(source) ? 'missing' : null
}

/**
 * 面板的「换品种」动作用：认不得这个品种时给原因，其余返回 null。认不得是交易所不认识（代码不是「代码@交易所」），
 * 或者目录已经从它的数据源拉到了、却没有这个代码；没连接、目录还没到时不知道，照样让设（连上以后面板显示空态）。
 */
export function unknownSymbol(ref: string, connections: readonly string[]): string | null {
  if (parseSymbolRef(ref).venue === null) return `不认识这个品种：${ref}（要写成「代码@交易所」）`
  const source = sourceFor(ref, connections)
  return source && lookupInstrument(directory, ref, source.id) === 'missing' ? `数据源里没有这个品种：${ref}` : null
}

/** 连上时返回目录（自动拉取），没连返回 null。 */
export function useDirectory(connections: readonly string[]): DirectoryState | null {
  const state = useSyncExternalStore(subscribe, () => directory)
  const connected = anyConnected(connections)
  const key = connections.join(',')
  useEffect(() => { if (connected) loadDirectory(connections) }, [connected, key])
  return connected ? state : null
}

/**
 * 一组品种的实时 24 小时行情（自选这类同时看很多品种的面板用），按品种所属的已连接数据源分别订阅。
 * 只含这次订阅里收到过的：品种、连接一变就把不在订阅里的旧值扔掉（断开再连上时不拿断开前的价当现价）；
 * 没收到的，调用方回到目录里的那份或显示「—」。
 */
export function useLiveQuotes(refs: readonly string[], connections: readonly string[]): ReadonlyMap<string, Quote24h> {
  const [live, setLive] = useState<ReadonlyMap<string, Quote24h>>(() => new Map())
  const key = `${connections.join(',')}|${refs.join(' ')}`
  useEffect(() => {
    const groups = new Map<DataSource, string[]>()
    for (const ref of refs) {
      const source = sourceFor(ref, connections)
      if (source) groups.set(source, [...(groups.get(source) ?? []), ref])
    }
    const covered = new Set([...groups.values()].flat())
    setLive((current) => ([...current.keys()].every((ref) => covered.has(ref)) ? current : new Map([...current].filter(([ref]) => covered.has(ref)))))
    const stops = [...groups].map(([source, list]) => source.subscribeQuotes(list, (quotes) => setLive((current) => {
      const next = new Map(current)
      for (const [ref, quote] of quotes) next.set(ref, quote)
      return next
    })))
    return () => { for (const stop of stops) stop() }
  }, [key])
  return live
}
