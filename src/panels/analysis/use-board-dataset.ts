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
  | { status: 'ready'; rows: DatasetTable['rows']; asOf: number }

const LOADING: BoardTable = { status: 'loading' }

/** params 是 null 时不取，一直是 loading。 */
export function useBoardDataset(dataset: string, params: Readonly<Record<string, string>> | null): BoardTable {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  const provider = params ? datasetProvider(dataset, connections, choices) : null
  const source = provider?.source ?? null
  const key = params && source ? JSON.stringify([dataset, source, params]) : null
  const [loaded, setLoaded] = useState<{ key: string; table: BoardTable } | null>(null)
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
          setLoaded({ key, table: { status: 'ready', rows: table.rows, asOf: table.asOf } })
          if (seconds !== null) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (!live) return
          setLoaded((old) =>
            // 重取失败留着上一次取到的（决策记录 0037），第一次就失败才写原因。
            old?.key === key && old.table.status === 'ready'
              ? old
              : {
                  key,
                  table: {
                    status: 'failed',
                    reason: reasonText(error),
                    absent: (error as { code?: unknown } | null)?.code === 'invalid_request',
                  },
                },
          )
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
  return loaded?.key === key ? loaded.table : LOADING
}
