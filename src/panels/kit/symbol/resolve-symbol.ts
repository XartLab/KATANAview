// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../../connections/connect/connection'
import type { Datafeed } from '@katanaview/chart'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'
import { useSelector } from '@tanstack/react-store'
import { useSyncExternalStore } from 'react'
import {
  directoryFailure,
  lookupInstrument,
  useDirectory,
  useServiceSources,
  type DirectoryState,
} from '../../../connections/sources/data-sources'
import { sourcesArriving, subscribeSourcesArriving } from '../../../connections/sources/service-feeds'
import { serviceSources } from '../../../connections/sources/service-sources'
import { sourceFor, type DataSource } from '../../../connections/sources/sources'
import { usePanelHost } from '../host'
import { useLocalServiceDisconnected } from '../use-service-down'

// 看一个品种的面板（图表、市场深度、成交带……）共用：品种 → 已连接的数据源 → 品种目录里的那一条，都有了才取数据、订阅。
// 照 TradingView 图表库的顺序：先 resolveSymbol（我们是查品种目录），认得这个品种再 getBars / subscribeBars；
// 认不得（代码写错、已下架）时停在空态、不订阅（TradingView 是 unknown_symbol，图上显示无效商品代码）。
// 还没到 ready 时的空态在 SymbolState.tsx。

export type ResolvedSymbol =
  /** 没选品种。 */
  | { state: 'idle' }
  /** 本机服务断了（还没拿到这个品种的数据源）。 */
  | { state: 'serviceDown'; symbol: string }
  /** 品种的数据源没连接。 */
  | { state: 'offline'; symbol: string }
  /** 品种目录还在取。 */
  | { state: 'loading'; symbol: string }
  /** 这个品种的数据源的品种目录没取到（别的数据源取没取到不管，决策记录 0037）。 */
  | { state: 'failed'; symbol: string; source: string; message: string }
  /** 数据源里没有这个品种（交易所不认识，或目录里没有这个代码）。 */
  | { state: 'unknown'; symbol: string }
  | {
      state: 'ready'
      symbol: string
      source: DataSource
      feed: Datafeed
      instrument: Instrument
      quote: Quote24h | null
    }

/**
 * 品种、它的已连接数据源、品种目录（没连接时 null）合成面板能不能开始取数据。
 * sourcesReceived：服务的数据源清单到了没有。用户登记的场所只在清单里，没到之前认不得场所不等于品种无效
 * （刷新页面后存着的自定义场所品种），先算没连接；清单到了还认不得才是 unknown。
 * arriving：用户开着连接、清单正在路上（service-feeds.ts 的 sourcesArriving）。这时说「没有行情」是错的，一闪就换成加载中，先算加载中。
 */
export function resolveSymbol(
  symbol: string | null,
  source: DataSource | null,
  directory: DirectoryState | null,
  sourcesReceived = true,
  arriving = false,
  serviceDown = false,
): ResolvedSymbol {
  if (symbol === null) return { state: 'idle' }
  if (serviceDown && !source) return { state: 'serviceDown', symbol }
  if (arriving && !source) return { state: 'loading', symbol }
  if (parseSymbolRef(symbol).venue === null)
    return sourcesReceived ? { state: 'unknown', symbol } : { state: 'offline', symbol }
  if (!source) return { state: 'offline', symbol }
  // 数据源在、目录还没开始取（刚连上的那一帧）：在取，不是没连接。
  if (!directory) return { state: 'loading', symbol }
  const found = lookupInstrument(directory, symbol, source.id)
  if (found === 'missing') return { state: 'unknown', symbol }
  if (found)
    return {
      state: 'ready',
      symbol,
      source,
      feed: source.feed(),
      instrument: found,
      quote: directory.quotes.get(symbol) ?? null,
    }
  const failure = directoryFailure(directory, source.id)
  // 公式品种的数据源是拼的：交回实际没取到的那个，重试按钮拿它重取。
  if (failure) return { state: 'failed', symbol, source: failure.source, message: failure.message }
  return { state: 'loading', symbol }
}

/** 面板当前品种的数据源（只认连接，不取品种目录）；没选品种、没连上是 null。看数据源声明了什么能力（如复权）用它。 */
export function usePanelSource(symbol: string | null, panelId?: string): DataSource | null {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  useServiceSources()
  return symbol ? sourceFor(symbol, connections, panelId) : null
}

/**
 * 面板当前品种的数据源与品种信息；连上了、目录没到时自动去取。
 * panelId：图表传自己的 id，单图回放时才只有发起的那张图换成回放的数据源；别的面板不传，只在全部图表的回放里跟着走。
 */
export function useResolvedSymbol(symbol: string | null, panelId?: string): ResolvedSymbol {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  useServiceSources()
  const received = useSyncExternalStore(serviceSources.subscribe, serviceSources.received, serviceSources.received)
  const source = symbol ? sourceFor(symbol, connections, panelId) : null
  const arriving = useSyncExternalStore(subscribeSourcesArriving, sourcesArriving, sourcesArriving)
  const serviceDown = useLocalServiceDisconnected()
  return resolveSymbol(
    symbol,
    source,
    useDirectory(source ? connections : []),
    received,
    arriving && connections.length > 0,
    serviceDown,
  )
}
