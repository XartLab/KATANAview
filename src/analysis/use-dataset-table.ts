// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { useEffect, useEffectEvent, useState } from 'react'
import { useServiceSources } from '../connections/sources/data-sources'
import { datasetProvider, knownDataset, type DatasetChoices } from '../connections/sources/sources'
import { serverProblem, type Problem } from '../i18n/problem'

// 自建分析页（#2783）取一张数据集的表：走现有数据集的 query.get（datasetProvider，认「数据集来源」里的选择），不另开取数路径。
// 刷新照热门榜（panels/watchlist/use-hot-data.ts）：按数据集声明的间隔重取，取不到隔一会儿再试；取到过的表留着，
// 这一次取不到就标成停住（决策记录 0037），不换成空白。

/** 取数失败后多久重试：30 秒，同热门榜的 RETRY_MS（use-hot-data.ts）。 */
const RETRY_MS = 30_000

export type DatasetTableState =
  /** 没有连接提供它；known 是服务报过的说明（知道是谁提供的），没报过是 null。 */
  | { status: 'no-provider'; known: { spec: DatasetSpec; source: string } | null }
  | { status: 'loading'; spec: DatasetSpec; source: string }
  | { status: 'error'; spec: DatasetSpec; source: string; reason: Problem }
  | {
      status: 'ready'
      spec: DatasetSpec
      source: string
      table: DatasetTable
      /** 这一次取不到、显示的是上一次的：停在什么时候和为什么。 */
      stale: { at: number; reason: Problem } | null
    }

function reasonOf(error: unknown): Problem {
  if (typeof error === 'object' && error !== null) {
    const reason = (error as { reason?: { text?: unknown } }).reason
    if (typeof reason?.text === 'string' && reason.text) return serverProblem(reason.text)
    if (error instanceof Error && error.message) return serverProblem(error.message)
  }
  return msg`取数失败，服务没有说原因`
}

type Loaded =
  | { key: string; table: DatasetTable; stale: { at: number; reason: Problem } | null; at: number }
  | { key: string; reason: Problem }

/** 停用的页面传 null：不取数。 */
export function useDatasetTable(
  dataset: string | null,
  connections: readonly string[],
  choices: DatasetChoices,
): DatasetTableState | null {
  const service = useServiceSources()
  const provider = dataset ? datasetProvider(dataset, connections, choices) : null
  const source = provider?.source ?? null
  const key = `${dataset}|${source}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const current = useEffectEvent(() => (dataset ? datasetProvider(dataset, connections, choices) : null))
  useEffect(() => {
    if (!dataset || !source) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let last: { table: DatasetTable; at: number } | null = null
    const load = () => {
      const found = current()
      if (!found) return
      const seconds = found.spec.refresh.kind === 'interval' ? found.spec.refresh.seconds : null
      found
        .query(dataset, {}, controller.signal)
        .then((table) => {
          if (controller.signal.aborted) return
          last = { table, at: Date.now() }
          setLoaded({ key, table, stale: null, at: last.at })
          if (seconds !== null) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          const reason = reasonOf(error)
          setLoaded(last ? { key, table: last.table, stale: { at: last.at, reason }, at: last.at } : { key, reason })
          timer = setTimeout(load, seconds === null ? RETRY_MS : Math.max(seconds * 1000, RETRY_MS))
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // service：本机服务的数据源清单变了（重连）也重取。
  }, [dataset, source, key, service])

  if (!dataset) return null
  if (!provider) return { status: 'no-provider', known: knownDataset(dataset) }
  const base = { spec: provider.spec, source: provider.name ?? provider.source }
  if (loaded?.key !== key) return { status: 'loading', ...base }
  if ('reason' in loaded) return { status: 'error', ...base, reason: loaded.reason }
  return { status: 'ready', ...base, table: loaded.table, stale: loaded.stale }
}
