// SPDX-License-Identifier: AGPL-3.0-only
import { replayTradesGap } from '@katanaview/market/wire'
import type { Trip } from '@katanaview/ledger'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { liveSourceFor } from '../../connections/sources'
import type { DataSource } from '../../connections/source-types'
import { usePanelHost } from '../kit/host'
import { loadTripPrices, type TripPrices } from './trip-prices'

// 取这一笔持仓期间的行情（#578）：品种所在交易所的实时数据源（不是回放那一份：这一笔是过去的事，回放的时钟不对）。
// 没有数据源同步给结果，有就异步取；换了一笔 / 数据源就重取，取到一半换掉的丢弃。null 是还在取。

const NO_SOURCE: TripPrices = { kind: 'none', reason: 'no-source' }

export function useTripPrices(trip: Trip): { prices: TripPrices | null; source: DataSource | null } {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const directory = useDirectory(connections)
  const source = liveSourceFor(trip.instrument, connections)
  const product = directory?.byRef.get(trip.instrument)?.product
  const key = `${trip.id}|${trip.openTime}|${trip.closeTime}|${source?.id ?? ''}|${product ?? ''}`
  const [done, setDone] = useState<{ key: string; prices: TripPrices } | null>(null)
  useEffect(() => {
    if (!source) return
    const abort = new AbortController()
    const now = source.now()
    // 有回溯上限的数据源（币安永续、OKX）：开仓那一刻已经超出逐笔范围就不取逐笔；目录里还不认得这个品种时同样不取，宁可退到 K 线
    const history = source.replayHistory
    const ticksReach =
      !history?.length || (product !== undefined && replayTradesGap(history, product, trip.openTime, now) === null)
    loadTripPrices({
      feed: source.feed(),
      ref: trip.instrument,
      openTime: trip.openTime,
      closeTime: trip.closeTime,
      now,
      ticksReach,
      signal: abort.signal,
    }).then(
      (prices) => {
        if (!abort.signal.aborted) setDone({ key, prices })
      },
      () => {},
    )
    return () => abort.abort()
    // key 已经包含了这些输入；source 对象每次取都是同一个，换了 id 才算换
    // oxlint-disable-next-line react/exhaustive-deps
  }, [key])
  if (!source) return { prices: NO_SOURCE, source: null }
  return { prices: done?.key === key ? done.prices : null, source }
}
