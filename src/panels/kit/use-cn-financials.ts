// SPDX-License-Identifier: AGPL-3.0-only
import { beijingDate, reportsOf, type FinancialReport } from '@katanaview/market/cn-financials'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useState } from 'react'
import { openSourceIds } from '../../connections/connection'
import { useServiceSources } from '../../connections/data-sources'
import { datasetProvider, knownDataset } from '../../connections/sources'
import { usePanelHost } from './host'
import { createSharedQuery } from './shared-query'
import { reasonText } from './use-cn-columns'

// 自选「财务」列的取数（#2851）：数据集 cn.financials 一只票一张表，自选里要的几只 A 股股票各取一次，结果按品种留着，
// 渲染时只拿留着的表算（市场包 cn-fin-reading.ts），不每行每次渲染都去问服务。
// - 同一个来源、同一只票、同一天，在数据集声明的刷新间隔里只问一次（shared-query.ts；东方财富与模拟源都声明 3600 秒，
//   报表一季度才变一次）；服务那头同一只票也缓存一小时（packages/service/src/exchanges/ashare/financials.ts 的 CACHE_MS），
//   所以开着自选一整天，每只票问上游的次数是小时级的。
// - 日子按数据源的时钟（回放与测试车道拨的时间也走它）：换了日子重取一次（往后拨时才有新公告的那几期）；新表回来之前照旧用上一张表，
//   读数按新日子挡（cn-financials.ts 的 asOf 只看严格早于这天公告的），往前拨不会看到未来的公告。
// - 同时最多 MAX_IN_FLIGHT 个请求在路上：自选里几十只票一起要时不把服务的东方财富队列（串行、限频）一下塞满，也给行情留连接。
// 只有 A 股股票才来这里（谁算 A 股股票由调用方判，ETF、指数、别的市场不取，格子里写原因）。

const DATASET = 'cn.financials'
/** 同时在路上的请求数。4 是取的保守值：浏览器对同一主机最多 6 个连接，留两个给行情与别的面板；没有实测，待定。 */
const MAX_IN_FLIGHT = 4
/** 多久看一次时钟换没换日子：同品种详情的「财务」（symbol-details/use-financials.ts），一秒。 */
const TICK_MS = 1000
/** 取不到时过多久再取：同自选 A 股列（use-cn-columns.ts 的 RETRY_MS）。 */
const RETRY_MS = 30_000

const sharedQuery = createSharedQuery<DatasetTable>()

let inFlight = 0
const waiting: (() => void)[] = []
/** 排队跑：在路上的满了就等前面的回来。 */
function limited<T>(run: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      inFlight += 1
      run()
        .then(resolve, reject)
        .finally(() => {
          inFlight -= 1
          waiting.shift()?.()
        })
    }
    if (inFlight < MAX_IN_FLIGHT) start()
    else waiting.push(start)
  })
}

/** 一只票的表：取到了是报告（每一版），取不到是原因。 */
export type CnFinTable = { reports: readonly FinancialReport[] } | { reason: string }

export type CnFinancials = {
  /** off：没要（列没显示或没有 A 股股票）；unavailable：没有连接提供这个数据集，reason 说为什么。 */
  status: 'off' | 'unavailable' | 'ready'
  reason?: string
  /** 北京时间的日子（数据源时钟那天）：读数按它对齐。 */
  date: string
  /** 品种 → 表；还在取的没有。 */
  tables: ReadonlyMap<string, CnFinTable>
}

/** 按时钟走的北京时间日子：每秒看一次，变了才重渲染。 */
function useClockDate(clock: () => number): string {
  const [date, setDate] = useState(() => beijingDate(clock()))
  // 调用方每次渲染给的可能是新的函数（数据源换了也跟着换）：定时器只排一次，每次读最新的那个。
  const read = useEffectEvent(() => beijingDate(clock()))
  useEffect(() => {
    const timer = setInterval(() => setDate(read()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return date
}

/**
 * symbols：要财务列的 A 股股票（去重、排好序的更省重渲染）；enabled 为 false 时什么都不取。clock 是这些品种的数据源的时钟。
 */
export function useCnFinancials(symbols: readonly string[], enabled: boolean, clock: () => number): CnFinancials {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  const date = useClockDate(clock)
  const provider = enabled && symbols.length > 0 ? datasetProvider(DATASET, connections, choices) : null
  const source = provider?.source ?? null
  // 表跟着来源走：换了来源，上一个来源的表不用。
  const [loaded, setLoaded] = useState<{ source: string | null; tables: ReadonlyMap<string, CnFinTable> }>({
    source: null,
    tables: new Map(),
  })
  const wanted = symbols.join(',')
  const currentProvider = useEffectEvent(() => datasetProvider(DATASET, connections, choices))
  useEffect(() => {
    if (!source || wanted === '') return
    const controller = new AbortController()
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const later = (run: () => void, delay: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        run()
      }, delay)
      timers.add(timer)
    }
    const load = (symbol: string) => {
      const current = currentProvider()
      if (!current) return
      const seconds = current.spec.refresh.kind === 'interval' ? current.spec.refresh.seconds : null
      const put = (table: CnFinTable) =>
        setLoaded((before) => {
          const tables = new Map(before.source === source ? before.tables : [])
          tables.set(symbol, table)
          return { source, tables }
        })
      // 共用的请求不跟着哪一个面板取消：面板关了只是不再理它的结果。
      sharedQuery(`${source}|${symbol}|${date}`, seconds === null ? 0 : seconds * 1000, () =>
        limited(() => current.query(DATASET, { symbol }, new AbortController().signal)),
      )
        .then((table) => {
          if (controller.signal.aborted) return
          put({ reports: reportsOf(table.rows).reports })
          if (seconds !== null) later(() => load(symbol), seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          put({ reason: reasonText(error) })
          later(() => load(symbol), RETRY_MS)
        })
    }
    for (const symbol of wanted.split(',')) load(symbol)
    return () => {
      controller.abort()
      for (const timer of timers) clearTimeout(timer)
    }
    // service：本机服务的数据源清单变了（重连）也重取。
  }, [source, wanted, date, service])
  if (!enabled || symbols.length === 0) return { status: 'off', date, tables: new Map() }
  if (!provider) {
    const known = knownDataset(DATASET)
    return {
      status: 'unavailable',
      date,
      tables: new Map(),
      reason: known
        ? t`没有连接提供「${known.spec.name}」（${known.source} 里有，没连上或没就绪）`
        : t`没有连接提供财务报表（数据集 cn.financials）：连「A 股公开数据」，或自接一个按同一形状给数的源`,
    }
  }
  return { status: 'ready', date, tables: loaded.source === source ? loaded.tables : new Map() }
}
