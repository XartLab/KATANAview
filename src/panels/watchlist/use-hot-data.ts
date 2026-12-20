// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useState } from 'react'
import { usePanelRefresh } from '../../connections/service/use-refresh-settings'
import { loadDirectory, useDirectory, useLiveQuotes, useServiceSources } from '../../connections/sources/data-sources'
import { datasetProvider, knownDataset } from '../../connections/sources/sources'
import { usePanelHost } from '../kit/host'
import {
  datasetOf,
  rankHot,
  rowsFromDirectory,
  rowsFromLimitUp,
  rowsFromSnapshot,
  type HotRow,
  type HotSelection,
} from './hot-lists'

// 热门榜的数据（#464）：A 股经数据集（cn.snapshot、cn.limitUp，按数据集的刷新间隔重取），加密用已连数据源的品种目录加实时 24 小时行情。
// 取不到写原因，不放假数据。哪个连接提供数据集跟分析组件一样（datasetProvider，认「数据集来源」里的选择）。

export type HotData =
  | { status: 'loading' }
  /** 没有连接提供这个数据集（dataset 是数据集编号，name 是它的名字，知道的话）。 */
  | { status: 'no-provider'; dataset: string; name: string | null; source: string | null }
  /** 一个数据源都没连（加密）。 */
  | { status: 'no-connection' }
  | { status: 'error'; reason: string }
  | { status: 'ready'; rows: HotRow[]; asOf: number | null }

/** 取数失败的原因：线上的错带了原因就用它的话，别的用错误本身的话。 */
function reasonText(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const reason = (error as { reason?: { text?: unknown } }).reason
    if (typeof reason?.text === 'string' && reason.text) return reason.text
    if (error instanceof Error && error.message) return error.message
  }
  return t`取数失败，服务没有说原因`
}

/** 取数失败后多久重试（毫秒）。 */
const RETRY_MS = 30_000
/** 加密的品种目录多久重拉一次（毫秒）；排名跟着变。 */
const DIRECTORY_MS = 60_000
/** 加密榜里订阅实时行情的行数（目录里的行情是拉的时候那一刻的）。 */
const LIVE_ROWS = 30

type Loaded = { key: string; rows: HotRow[]; asOf: number | null } | { key: string; error: string }

export function useHotData(selection: HotSelection): HotData {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  const auto = usePanelRefresh('hot')
  const dataset = datasetOf(selection.market, selection.list)
  const provider = dataset ? datasetProvider(dataset, connections, choices) : null
  const source = provider?.source ?? null
  const key = `${dataset}|${source}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  // 重取时要最新的连接与选择；它们变了 source 会跟着变，不放进依赖。
  const currentProvider = useEffectEvent(() => (dataset ? datasetProvider(dataset, connections, choices) : null))
  useEffect(() => {
    if (!dataset || !source) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      const current = currentProvider()
      if (!current) return
      const seconds = current.spec.refresh.kind === 'interval' ? current.spec.refresh.seconds : null
      current
        .query(dataset, {}, controller.signal)
        .then((table) => {
          if (controller.signal.aborted) return
          const rows = dataset === 'cn.limitUp' ? rowsFromLimitUp(table.rows) : rowsFromSnapshot(table.rows)
          setLoaded({ key, rows, asOf: table.asOf })
          if (seconds !== null && auto) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setLoaded({ key, error: reasonText(error) })
          timer = setTimeout(load, seconds === null ? RETRY_MS : Math.max(seconds * 1000, RETRY_MS))
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // service：本机服务的数据源清单变了（重连）也重取；auto：自动刷新开关变了重排定时。
  }, [dataset, source, key, service, auto])

  const crypto = selection.market === 'crypto'
  const directory = useDirectory(crypto ? connections : [])
  useEffect(() => {
    if (!crypto || !auto) return
    const timer = setInterval(() => loadDirectory(connections, true), DIRECTORY_MS)
    return () => clearInterval(timer)
  }, [crypto, connections, auto])
  // 前几名订阅实时行情，排名用最新的；目录里的是拉那一刻的。
  const base = directory ? rowsFromDirectory(directory.instruments, directory.quotes) : []
  const top = rankHot(selection.list, base, { venues: selection.venues, limit: LIVE_ROWS }).rows.map(
    (item) => item.row.ref,
  )
  const live = useLiveQuotes(crypto ? top : [], connections)

  if (crypto) {
    if (directory === null) return { status: 'no-connection' }
    if (directory.status === 'error')
      return { status: 'error', reason: directory.failures[0]?.message ?? reasonText(null) }
    if (directory.status !== 'ready') return { status: 'loading' }
    return { status: 'ready', rows: rowsFromDirectory(directory.instruments, directory.quotes, live), asOf: null }
  }
  if (!dataset) return { status: 'loading' }
  if (!provider) {
    const known = knownDataset(dataset)
    return { status: 'no-provider', dataset, name: known?.spec.name ?? null, source: known?.source ?? null }
  }
  if (loaded?.key !== key) return { status: 'loading' }
  return 'error' in loaded
    ? { status: 'error', reason: loaded.error }
    : { status: 'ready', rows: loaded.rows, asOf: loaded.asOf }
}
