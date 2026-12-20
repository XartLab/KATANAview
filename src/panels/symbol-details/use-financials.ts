// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow, DatasetSpec } from '@katanaview/market/wire/dataset'
import { beijingDate } from '@katanaview/market/cn-financials'
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useState } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { usePanelRefresh } from '../../connections/service/use-refresh-settings'
import { useServiceSources } from '../../connections/sources/data-sources'
import { datasetProvider, knownDataset } from '../../connections/sources/sources'
import { usePanelHost } from '../kit/host'
import { reasonText } from '../kit/table/use-cn-columns'

// 品种详情「财务」的取数（#2756）：数据集 cn.financials，参数是品种；按数据源的时钟（source.now：实时是墙上时间，回放与测试车道拨的时间也走它）
// 那天的日子对齐（交易日 D 只看得到 D 之前公告的，算法在市场包 cn-financials.ts）。日子一变就重取一次：往后拨时上游才会有新公告的那几期，
// 往前拨时界面按日子挡（表里的新公告不显示）。取不到写原因，不放假数据；哪个连接提供数据集同自选的 A 股列（datasetProvider，认「数据集来源」的选择）。

const DATASET = 'cn.financials'
/** 多久看一次时钟换没换日子：一秒，跨过午夜（或拨时钟）最多晚一秒。 */
const TICK_MS = 1000
/** 取不到时过多久再取：同自选 A 股列的 30 秒（use-cn-columns.ts 的 RETRY_MS）。 */
const RETRY_MS = 30_000

/**
 * 下一次什么时候再取（毫秒；null 是不再定时取，只等换日、换品种、重连）：取到了按数据集声明的刷新间隔（DatasetSpec.refresh，
 * 东方财富与模拟源都是 3600 秒）；取不到照旧过 RETRY_MS 再取（不等一小时）。取到后也要排下一次：服务端同一只票缓存一小时，
 * 换日那一次可能拿到的还是缓存里的旧表，不定时重取就要等到下一个换日（#2759 的 Codex 评审第 1 条）。
 */
export function nextFetchDelay(refresh: DatasetSpec['refresh'], failed: boolean): number | null {
  const interval = refresh.kind === 'interval' ? refresh.seconds * 1000 : null
  return failed ? RETRY_MS : interval
}

export type FinancialsData = {
  rows: readonly DatasetRow[] | null
  reason: string | null
  /** 按哪天对齐（北京时间）。 */
  date: string
}

/** 按时钟走的北京时间日子：每秒看一次，变了才重渲染。 */
function useClockDate(clock: () => number): string {
  const [date, setDate] = useState(() => beijingDate(clock()))
  useEffect(() => {
    const timer = setInterval(() => setDate(beijingDate(clock())), TICK_MS)
    return () => clearInterval(timer)
  }, [clock])
  return date
}

export function useFinancials(symbol: string, clock: () => number): FinancialsData {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  const auto = usePanelRefresh('details')
  const date = useClockDate(clock)
  const provider = datasetProvider(DATASET, connections, choices)
  const source = provider?.source ?? null
  const key = `${source}|${symbol}|${date}`
  const [loaded, setLoaded] = useState<{
    key: string
    rows: readonly DatasetRow[] | null
    reason: string | null
  } | null>(null)
  const currentProvider = useEffectEvent(() => datasetProvider(DATASET, connections, choices))
  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      const current = currentProvider()
      if (!current) return
      current
        .query(DATASET, { symbol }, controller.signal)
        .then((table) => {
          if (controller.signal.aborted) return
          setLoaded({ key, rows: table.rows, reason: null })
          const delay = auto ? nextFetchDelay(current.spec.refresh, false) : null
          if (delay !== null) timer = setTimeout(load, delay)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setLoaded({ key, rows: null, reason: reasonText(error) })
          const delay = nextFetchDelay(current.spec.refresh, true)
          if (delay !== null) timer = setTimeout(load, delay)
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // service：本机服务的数据源清单变了（重连）也重取；auto：自动刷新开关变了重排定时。
  }, [key, source, symbol, service, auto])
  if (!provider) {
    const known = knownDataset(DATASET)
    return {
      rows: null,
      date,
      reason: known
        ? t`没有连接提供「${known.spec.name}」（${known.source} 里有，没连上或没就绪）`
        : t`没有连接提供财务报表（数据集 cn.financials）：连「A 股公开数据」，或自接一个按同一形状给数的源`,
    }
  }
  // 换了日子还没取回来时，先按新日子挡着上一次的表（往前拨立刻不显示新公告的；往后拨等新表到）。
  if (!loaded || !loaded.key.startsWith(`${source}|${symbol}|`)) return { rows: null, reason: null, date }
  return { rows: loaded.rows, reason: loaded.reason, date }
}
