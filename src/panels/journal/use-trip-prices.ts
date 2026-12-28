// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { replayTradesGap } from '@katanaview/market/wire/protocol'
import type { InstrumentSpec, Trip } from '@katanaview/ledger'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useSyncExternalStore } from 'react'
import { useDirectory, type DirectoryState } from '../../connections/sources/data-sources'
import { liveSourceFor } from '../../connections/sources/sources'
import type { DataSource } from '../../connections/sources/source-types'
import { usePanelHost } from '../kit/host'
import { cachedExcursionState, type ExcursionState } from './trip-excursion-view'
import { createLoader } from './trip-loader'
import { loadTripPrices, type TripPrices } from './trip-prices'

// 取这一笔持仓期间的行情（#578，决策记录 0005）：品种所在交易所的实时数据源（不是回放那一份：这一笔是过去的事，回放的时钟不对）。
// 没有数据源同步给结果「没有行情源」，有就异步取；单笔页和「交易」页的格子共用同一份缓存（trip-loader.ts：只取挂上来的格子要的、同时最多三笔）。
// 进行中的一笔行情还在走，缓存 30 秒；已平的一笔不会再变，缓存到页面关。

const NO_SOURCE: TripPrices = { kind: 'none', reason: 'no-source' }
const OPEN_TTL = 30_000
const CONCURRENCY = 3

export const tripPriceLoader = createLoader<TripPrices>({ concurrency: CONCURRENCY })

type Env = { source: DataSource; product: string | undefined }

/** 这个品种所在交易所的实时数据源与品种目录里的产品类型；没有数据源是 null。 */
export function tripEnv(
  connections: readonly string[],
  directory: DirectoryState | null,
  instrument: string,
): { source: DataSource | null; product: string | undefined } {
  return { source: liveSourceFor(instrument, connections), product: directory?.byRef.get(instrument)?.product }
}

export const tripPriceKey = (trip: Pick<Trip, 'id' | 'openTime' | 'closeTime' | 'instrument'>, env: Env) =>
  `${trip.id}|${trip.openTime}|${trip.closeTime}|${env.source.id}|${env.product ?? ''}`

function startLoad(trip: Trip, { source, product }: Env): Promise<TripPrices> {
  const now = source.now()
  // 有回溯上限的数据源（币安永续、OKX）：开仓那一刻已经超出逐笔范围就不取逐笔；目录里还不认得这个品种时同样不取，宁可退到 K 线
  // 这里只取一小段、慢一点也等得起，本机没存着的（stored）照样现取
  const history = source.replayHistory?.map((item) => ({ ...item, stored: undefined }))
  const ticksReach =
    !history?.length ||
    (product !== undefined && replayTradesGap(history, product, trip.instrument, trip.openTime, now) === null)
  return loadTripPrices({
    feed: source.feed(),
    ref: trip.instrument,
    openTime: trip.openTime,
    closeTime: trip.closeTime,
    now,
    ticksReach,
    // 缓存是共用的，不跟着某个格子取消
    signal: new AbortController().signal,
  })
}

/** 缓存里这一笔的行情（没取到、没有数据源是 undefined）：复制、导出、排序用，不触发取。 */
export function peekTripPrices(trip: Trip, env: { source: DataSource | null; product: string | undefined }) {
  if (!env.source) return NO_SOURCE
  return tripPriceLoader.peek(tripPriceKey(trip, { source: env.source, product: env.product }))
}

/** 这一笔的行情；null 是还在取。格子挂上来才开始取（滚走了、还没开始取的就不取了）。 */
export function useTripPrices(trip: Trip): { prices: TripPrices | null; source: DataSource | null } {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const { source, product } = tripEnv(connections, directory, trip.instrument)
  const key = source ? tripPriceKey(trip, { source, product }) : ''
  const subscribe = useMemo(
    () => (listener: () => void) =>
      source
        ? tripPriceLoader.subscribe(
            key,
            () => startLoad(trip, { source, product }),
            listener,
            trip.closeTime === null ? OPEN_TTL : undefined,
          )
        : () => {},
    // key 已经包含了这些输入；source 对象每次取都是同一个，换了 id 才算换
    // oxlint-disable-next-line react/exhaustive-deps
    [key],
  )
  const cached = useSyncExternalStore(subscribe, () => (source ? tripPriceLoader.peek(key) : NO_SOURCE))
  return { prices: source ? (cached ?? null) : NO_SOURCE, source }
}

/** 这一笔的最大浮亏 / 浮盈：行情 → ledger 的 tripExcursion。loading 是还在取。 */
export function useTripExcursion(trip: Trip, spec: InstrumentSpec | undefined): ExcursionState {
  const { prices } = useTripPrices(trip)
  return prices === null ? { kind: 'loading' } : cachedExcursionState(trip, spec, prices)
}
