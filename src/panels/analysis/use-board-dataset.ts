// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { datasetProvider } from '../../connections/sources/sources'
import { usePanelHost } from '../kit/host'
import { createSharedQuery } from '../kit/symbol/shared-query'
import { reasonText } from '../kit/table/use-cn-columns'

// 看板外壳自己要的表（#3124）：题材条、选中题材的名单、股票栏。同一个来源、同一份参数在一个刷新间隔里只取一次。

const RETRY_MS = 30_000
const shared = createSharedQuery<DatasetTable>()

/** 交出来的结果总是现在这份参数的：参数刚变、新的还没到时是 loading，不拿旧参数的表顶。 */
export type BoardTable =
  | { status: 'loading' }
  /** absent：上游答了，说没有这一项（参数里的名字它不认），不是没取到。 */
  | { status: 'failed'; reason: string; absent?: boolean }
  /** incomplete：上游写的哪里不全；stopped：后来重取失败，rows 停在 at 那次取到的。 */
  | {
      status: 'ready'
      rows: DatasetTable['rows']
      asOf: number
      /** 数是谁给的（来源的编号）。 */
      provider?: string
      incomplete?: string
      stopped?: { at: number; reason: string }
    }

const LOADING: BoardTable = { status: 'loading' }

/** 最近一次取到的是哪份参数的、什么时候取到的。 */
export type Loaded = { key: string; at: number; table: BoardTable }

export const loadedTable = (key: string, { rows, asOf, source }: DatasetTable, at: number): Loaded => ({
  key,
  at,
  table: {
    status: 'ready',
    rows,
    asOf,
    provider: source.provider,
    ...(source.incomplete ? { incomplete: source.incomplete } : {}),
  },
})

/** 重取失败留着上一次取到的（决策记录 0037），写明停在什么时候；同一份参数还没取到过才是失败。 */
export function afterFailure(old: Loaded | null, key: string, error: unknown, at: number): Loaded {
  const reason = reasonText(error)
  if (old?.key === key && old.table.status === 'ready')
    return { ...old, table: { ...old.table, stopped: { at: old.at, reason } } }
  const absent = (error as { code?: unknown } | null)?.code === 'invalid_request'
  return { key, at, table: { status: 'failed', reason, absent } }
}

/** 现在这份参数的表；手上那份是别的参数的，就还在取。 */
export const tableFor = (loaded: Loaded | null, key: string | null): BoardTable =>
  loaded !== null && loaded.key === key ? loaded.table : LOADING

/** params 是 null 时不取，一直是 loading。 */
export function useBoardDataset(dataset: string, params: Readonly<Record<string, string>> | null): BoardTable {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  const provider = params ? datasetProvider(dataset, connections, choices) : null
  const source = provider?.source ?? null
  const key = params && source ? JSON.stringify([dataset, source, params]) : null
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const current = useEffectEvent(() => datasetProvider(dataset, connections, choices))
  useEffect(() => {
    if (key === null) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const wanted = (JSON.parse(key) as [string, string, Record<string, string>])[2]
    const load = () => {
      const now = current()
      if (!now) return
      const seconds = now.spec.refresh.kind === 'interval' ? now.spec.refresh.seconds : null
      // 请求是共用的，不跟着哪一处取消：不要了只是不再理它的结果。
      shared(key, seconds === null ? 0 : seconds * 1000, () => now.query(dataset, wanted, new AbortController().signal))
        .then((table) => {
          if (!live) return
          setLoaded(loadedTable(key, table, Date.now()))
          if (seconds !== null) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (!live) return
          setLoaded((old) => afterFailure(old, key, error, Date.now()))
          timer = setTimeout(load, seconds === null ? RETRY_MS : Math.max(seconds * 1000, RETRY_MS))
        })
    }
    load()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [dataset, key, service])
  // 同一个对象：下游的名单按它记，每次渲染换一个会跟着重算。
  const lost = useMemo((): BoardTable => ({ status: 'failed', reason: t`没有连接提供这份数据` }), [])
  if (!params) return LOADING
  if (!provider) return lost
  return tableFor(loaded, key)
}
