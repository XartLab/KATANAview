// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'
import { formulaInstrument, formulaLegs, formulaRef, parseFormulaRef, type Formula } from '@katanaview/market/formula'
import type { Upstream } from '@katanaview/market/wire/protocol'
import { t } from '@lingui/core/macro'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { log } from '../../logging/log'
import { sourceShortName } from '../connect/connection-view'
import { currentReplay, subscribeReplay, type Replay } from './replay'
import { serviceSources } from './service-sources'
import { sourceHealth } from './source-health'
import { activeSources, liveSourceFor, sourceFor, sourceParts, type DataSource } from './sources'

// 主线程上的数据源与品种目录（React 用）。数据源清单本身在 sources.ts，画图 Worker 也读它。

export { isDataSourceId } from './sources'

/**
 * 本机服务报的数据源（变了重新渲染）。用 sourceFor 这类按清单找数据源的组件要订阅它：服务连上、清单到了以后才认得 service: 开头的数据源。
 */
export const useServiceSources = (): readonly DataSource[] =>
  useSyncExternalStore(serviceSources.subscribe, serviceSources.list, serviceSources.list)

/** 连接窗里列的全部数据源：服务报的（变了重新渲染）。 */
/** 有没有供数的数据源（连上的实时数据源，或者开着的回放）。 */
export const anyConnected = (connections: readonly string[]): boolean => activeSources(connections).length > 0

/** 这个线程里现在的回放（变了重新渲染）。 */
export const useReplay = (): Replay | null => useSyncExternalStore(subscribeReplay, currentReplay, currentReplay)

/** 品种目录没取到的一个数据源（决策记录 0037：一个源坏了只坏它自己，别的源照常能搜）。 */
export type DirectoryFailure = {
  /** 数据源 id。 */
  source: string
  /** 数据源给人看的名字（不带「（本机服务）」，搜索窗里那一行写它）。 */
  name: string
  message: string
  /** 服务给的上游结构化原因（交易所错误码、HTTP 状态，#1670）：横幅按它出排障的话，没有或认不出才显示 message 原文。 */
  upstream?: Upstream
}

export type DirectoryState = {
  /** error 只在每个数据源都没取到时；部分没取到是 ready，没取到的列在 failures 里。 */
  status: 'idle' | 'loading' | 'ready' | 'error'
  refreshing: boolean
  instruments: Instrument[]
  quotes: Map<string, Quote24h>
  byRef: Map<string, Instrument>
  /** 公开目录或日参考值，不能当作已接入行情。 */
  referenceRefs?: ReadonlySet<string>
  /** 这份目录是从哪些数据源拉的（数据源 id，含没取到的）；拉失败时还是上次拉到的那些。 */
  sources: readonly string[]
  /** 正在请求的源。首次返回前不算已取得目录，不能据此判定品种不存在。 */
  pending?: readonly string[]
  /** 没取到、手里也没有上次结果的数据源（按 sources 的顺序）。 */
  failures: readonly DirectoryFailure[]
  loadedAt: number
}

type DirectoryPart = Awaited<ReturnType<DataSource['directory']>>

// 品种目录全局只拉一份（所有供数的数据源合在一起，回放开着时含回放），一分钟内重复打开不重拉。
// 按源发布：一个源没取到不拖垮别的源；它上次取到过就留着上次的，没有才记进 failures。
let directory: DirectoryState = {
  status: 'idle',
  refreshing: false,
  instruments: [],
  quotes: new Map(),
  byRef: new Map(),
  sources: [],
  failures: [],
  loadedAt: 0,
}
/** 每个数据源上次取到的那份（合成 directory 用；只重试一个源时别的源原样留着）。 */
const parts = new Map<string, DirectoryPart>()
const failed = new Map<string, DirectoryFailure>()
const requests = new Map<string, symbol>()
let requested: readonly string[] = []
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

/** 数据源 id 去掉 service: 前缀（health 按服务里的 id 记）。 */
const rawId = (id: string) => id.replace(/^service:/, '')

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** 按连接顺序合并，保留已经到手的目录；只有全部完成且全部失败才是 error。 */
function compose(): DirectoryState {
  const pending = requested.filter((id) => requests.has(id))
  const ids = requested.filter((id) => parts.has(id) || failed.has(id))
  const failures = ids.flatMap((id) => failed.get(id) ?? [])
  const present = ids.flatMap((id) => parts.get(id) ?? [])
  const instruments = present.flatMap((part) => part.instruments)
  const waiting = pending.length > 0 && instruments.length === 0
  return {
    status: waiting ? 'loading' : present.length === 0 && failures.length > 0 ? 'error' : 'ready',
    refreshing: !waiting && pending.length > 0,
    pending,
    instruments,
    quotes: new Map(present.flatMap((part) => [...part.quotes])),
    byRef: new Map(instruments.map((item) => [item.ref, item])),
    sources: ids,
    failures,
    loadedAt: Date.now(),
  }
}

async function readPart(source: DataSource, token: symbol) {
  const { id } = source
  try {
    const part = await source.directory()
    if (requests.get(id) !== token) return
    parts.set(id, part)
    sourceHealth.ok(rawId(id))
  } catch (reason) {
    if (requests.get(id) !== token) return
    const message = reasonOf(reason)
    log.error('connections.data', `品种目录拉取失败（${id}）：${message}`)
    sourceHealth.fail(rawId(id), reason)
    const upstream = (reason as { upstream?: Upstream } | null)?.upstream
    if (!parts.has(id))
      failed.set(id, {
        source: id,
        name: sourceShortName(source),
        message,
        ...(upstream ? { upstream } : {}),
      })
  }
  requests.delete(id)
  publish(compose())
}

/** 逐源复用在途请求；只重试一个源时不重拉其他市场。断开的源立即移除，旧响应凭标记丢弃。 */
export function loadDirectory(connections: readonly string[], force = false, only?: string) {
  const sources = activeSources(connections)
  const ids = sources.map((source) => source.id)
  const same = ids.join(',') === requested.join(',')
  const fresh = Date.now() - directory.loadedAt < 60_000
  if (!force && same && (requests.size || (directory.status === 'ready' && failed.size === 0 && fresh))) return
  for (const id of requested) {
    if (ids.includes(id)) continue
    parts.delete(id)
    failed.delete(id)
    requests.delete(id)
  }
  requested = ids
  const single = only !== undefined && same && ids.includes(only)
  for (const source of sources) {
    const { id } = source
    if (requests.has(id) || (single && id !== only) || (!force && fresh && parts.has(id))) continue
    const token = Symbol(id)
    requests.set(id, token)
    failed.delete(id)
    void readPart(source, token)
  }
  publish(compose())
}

/** 订阅现在的品种目录，不触发拉取（拉取由用得到行情的面板做）：页签上写 A 股简称这类只读名字的地方用。 */
export const useDirectoryView = (): DirectoryState =>
  useSyncExternalStore(subscribe, currentDirectory, currentDirectory)

/** 现在的品种目录（不订阅；组件用 useDirectory）。 */
export const currentDirectory = (): DirectoryState => directory

/**
 * 不在 React 里要一份品种目录（Agent 的 market 工具，#3105）：按这些连接拉（一分钟内拉过的不重拉，同 loadDirectory），
 * 等这些源都回了（取到或没取到）再给。不另设超时：每个源的目录请求自己会成功或失败，没取到的源照样记在 failures 里。
 */
export function awaitDirectory(connections: readonly string[]): Promise<DirectoryState> {
  loadDirectory(connections)
  const settled = () => directory.status !== 'loading' && !directory.pending?.length
  if (settled()) return Promise.resolve(directory)
  return new Promise((resolve) => {
    const stop = subscribe(() => {
      if (!settled()) return
      stop()
      resolve(directory)
    })
  })
}

/** 现在拉到的品种目录里的这个品种（回放场所按它定合约规格与默认数量）；目录还没到、没有这个品种时是 undefined。 */
export const knownInstrument = (ref: string): Instrument | undefined => directory.byRef.get(ref)

// 公式品种目录里没有，由各条腿现拼。同一份目录拼一次（面板拿它当依赖，对象不能每次换）。
const formulas = new WeakMap<DirectoryState, Map<string, Instrument>>()

function lookupFormula(state: DirectoryState, formula: Formula): Instrument | 'missing' | null {
  const legs = formulaLegs(formula).map((leg) => state.byRef.get(leg))
  const [first] = legs
  if (!first || legs.includes(undefined)) {
    // 哪条腿不在目录里：目录全到齐、没有取失败的，才说是没有这个品种。
    return state.status === 'ready' && !state.refreshing && state.failures.length === 0 ? 'missing' : null
  }
  const ref = formulaRef(formula)
  let built = formulas.get(state)
  if (!built) formulas.set(state, (built = new Map()))
  let instrument = built.get(ref)
  if (!instrument) built.set(ref, (instrument = formulaInstrument(formula, first, state.quotes)))
  return instrument
}

/**
 * 在目录里找品种：有就返回它；目录已经从这个品种的数据源拉到了、却没有这个代码时返回 'missing'（代码写错、已下架）；
 * 还不知道（目录没到、这个数据源没取到、拉的不是这个数据源）时返回 null。
 */
export function lookupInstrument(state: DirectoryState, ref: string, source: string): Instrument | 'missing' | null {
  const formula = parseFormulaRef(ref)
  if (formula) return lookupFormula(state, formula)
  const instrument = state.byRef.get(ref)
  if (instrument) return instrument
  return state.status === 'ready' && state.sources.includes(source) && !directoryFailure(state, source)
    ? 'missing'
    : null
}

/** 这个数据源的品种目录没取到时的那一条（原因在里面），取到了是 undefined。 */
export const directoryFailure = (state: DirectoryState, source: string): DirectoryFailure | undefined =>
  state.failures.find((item) => sourceParts(source).includes(item.source))

/**
 * 面板的「换品种」动作用：认不得这个品种时给原因，其余返回 null。认不得是交易所不认识（代码不是「代码.场所」），
 * 或者目录已经从它的数据源拉到了、却没有这个代码；没连接、目录还没到时不知道，照样让设（连上以后面板显示空态）。
 */
export function unknownSymbol(ref: string, connections: readonly string[]): string | null {
  if (parseSymbolRef(ref).venue === null) return t`不认识这个品种：${ref}（要写成「代码.场所」）`
  const source = sourceFor(ref, connections)
  return source && lookupInstrument(directory, ref, source.id) === 'missing' ? t`数据源里没有这个品种：${ref}` : null
}

/** 连上时返回目录（自动拉取），没连返回 null。 */
export function useDirectory(connections: readonly string[]): DirectoryState | null {
  const state = useSyncExternalStore(subscribe, currentDirectory, currentDirectory)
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

/** 自选切到后台时维持实时订阅。行情更新不需要触发工作台重画，也不送进回放。 */
export function useBackgroundQuotes(refs: readonly string[], connections: readonly string[]) {
  const service = useServiceSources()
  const refList = refs.join(' ')
  const connectionList = connections.join(',')
  useEffect(() => {
    if (!refList || !connectionList) return
    const groups = groupBySource(refList.split(' '), connectionList.split(','), true)
    const stops = [...groups].map(([source, symbols]) => source.subscribeQuotes(symbols, () => {}))
    return () => stops.forEach((stop) => stop())
  }, [refList, connectionList, service])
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
      source.subscribeQuotes(
        list,
        (quotes) =>
          setLive((state) => {
            const next = new Map(state.quotes)
            for (const [ref, quote] of quotes) next.set(ref, quote)
            return { ...state, quotes: next }
          }),
        // 行情中断了：这一批品种的旧价清掉，空着比显示过时的价强。
        (up) => {
          if (up) return
          setLive((state) => {
            if (!list.some((ref) => state.quotes.has(ref))) return state
            const next = new Map(state.quotes)
            for (const ref of list) next.delete(ref)
            return { ...state, quotes: next }
          })
        },
      ),
    )
    return () => {
      for (const stop of stops) stop()
    }
  }, [refList, connectionList, liveOnly, session, service])
  return current.quotes
}
