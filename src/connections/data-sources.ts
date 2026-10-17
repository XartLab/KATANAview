// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef, type Instrument, type Quote24h } from '@katanaview/market'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { log } from '../logging/log'
import { currentReplay, subscribeReplay, type Replay } from './replay'
import { serviceSources } from './service-sources'
import { activeSources, liveSourceFor, sourceFor, type DataSource } from './sources'

// 主线程上的数据源与品种目录（React 用）。数据源清单本身在 sources.ts，画图 Worker 也读它。

export { isDataSourceId } from './sources'

/**
 * 本机服务报的数据源（变了重新渲染）。用 sourceFor 这类按清单找数据源的组件要订阅它：服务连上、清单到了以后才认得 service: 开头的数据源。
 */
export const useServiceSources = (): readonly DataSource[] =>
  useSyncExternalStore(serviceSources.subscribe, serviceSources.list, serviceSources.list)

/** 连接窗里列的全部数据源：服务报的（变了重新渲染）。 */
export const useDataSources = useServiceSources

/** 有没有供数的数据源（连上的实时数据源，或者开着的回放）。 */
export const anyConnected = (connections: readonly string[]): boolean => activeSources(connections).length > 0

/** 这个线程里现在的回放（变了重新渲染）。 */
export const useReplay = (): Replay | null => useSyncExternalStore(subscribeReplay, currentReplay)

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

// 品种目录全局只拉一份（所有供数的数据源合在一起，回放开着时含回放），一分钟内重复打开不重拉；拉失败保留上次的结果。
let directory: DirectoryState = {
  status: 'idle',
  refreshing: false,
  instruments: [],
  quotes: new Map(),
  byRef: new Map(),
  sources: [],
  loadedAt: 0,
}
const listeners = new Set<() => void>()
const publish = (next: DirectoryState) => {
  directory = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function loadDirectory(connections: readonly string[], force = false) {
  const sources = activeSources(connections)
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
      publish({
        status: 'ready',
        refreshing: false,
        instruments,
        quotes,
        byRef: new Map(instruments.map((item) => [item.ref, item])),
        sources: ids,
        loadedAt: Date.now(),
      })
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      log.error('connections.data', `品种目录拉取失败（${ids.join('、') || '无数据源'}）：${message}`)
      publish({ ...directory, status: hadData ? 'ready' : 'error', refreshing: false, message })
    })
}

/** 现在拉到的品种目录里的这个品种（回放场所按它定合约规格与默认数量）；目录还没到、没有这个品种时是 undefined。 */
export const knownInstrument = (ref: string): Instrument | undefined => directory.byRef.get(ref)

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
  const replay = useReplay()
  const service = useServiceSources()
  const connected = anyConnected(connections)
  // 连接按内容比（数组每次渲染可能是新的）；回放换了也重拉（目录里的行情跟着回放）。
  const connectionList = connections.join(',')
  const session = replay?.session ?? ''
  useEffect(() => {
    if (connected) loadDirectory(connectionList.split(','))
    // 服务的清单变了（连上、能力变了）也重拉：同一个交易所换成经服务的那份，目录从它那里取。
  }, [connected, connectionList, session, service])
  return connected ? state : null
}

/** 按数据源把品种分组（liveOnly 时只用实时的数据源）；没有数据源的品种不在里面。 */
function groupBySource(refs: readonly string[], connections: readonly string[], liveOnly: boolean) {
  const groups = new Map<DataSource, string[]>()
  for (const ref of refs) {
    const source = (liveOnly ? liveSourceFor : sourceFor)(ref, connections)
    if (source) groups.set(source, [...(groups.get(source) ?? []), ref])
  }
  return groups
}

/**
 * 一组品种的实时 24 小时行情（自选这类同时看很多品种的面板用），按品种所属的数据源分别订阅；回放开着时是回放的。
 * liveOnly 时只要实时的（价格告警按实时行情判断，建告警时的现价也要实时的）。
 * 只含这次订阅里收到过的：品种、连接一变就把不在订阅里的旧值扔掉（断开再连上时不拿断开前的价当现价）；
 * 没收到的，调用方回到目录里的那份或显示「—」。
 */
export function useLiveQuotes(
  refs: readonly string[],
  connections: readonly string[],
  liveOnly = false,
): ReadonlyMap<string, Quote24h> {
  const replay = useReplay()
  const service = useServiceSources()
  // 品种与连接按内容比（数组每次渲染可能是新的）。
  const refList = refs.join(' ')
  const connectionList = connections.join(',')
  const session = liveOnly ? '' : (replay?.session ?? '')
  const key = `${connectionList}|${session}|${refList}`
  // 收到的报价记着是哪一次订阅的。订阅变了，不在新订阅里的旧值先扔掉：由 props 推导，在渲染时调整。
  const [live, setLive] = useState<{ key: string; quotes: ReadonlyMap<string, Quote24h> }>(() => ({
    key,
    quotes: new Map(),
  }))
  let current = live
  if (live.key !== key) {
    const covered = new Set([...groupBySource(refs, connections, liveOnly).values()].flat())
    const kept = [...live.quotes.keys()].every((ref) => covered.has(ref))
      ? live.quotes
      : new Map([...live.quotes].filter(([ref]) => covered.has(ref)))
    current = { key, quotes: kept }
    setLive(current)
  }
  useEffect(() => {
    const groups = groupBySource(refList ? refList.split(' ') : [], connectionList.split(','), liveOnly)
    const stops = [...groups].map(([source, list]) =>
      source.subscribeQuotes(list, (quotes) =>
        setLive((state) => {
          const next = new Map(state.quotes)
          for (const [ref, quote] of quotes) next.set(ref, quote)
          return { ...state, quotes: next }
        }),
      ),
    )
    return () => {
      for (const stop of stops) stop()
    }
  }, [refList, connectionList, liveOnly, session, service])
  return current.quotes
}
