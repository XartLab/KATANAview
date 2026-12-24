// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../../connections/connect/connection'
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { usePanelRefresh } from '../../../connections/service/use-refresh-settings'
import { useServiceSources } from '../../../connections/sources/data-sources'
import { datasetProvider, knownDataset } from '../../../connections/sources/sources'
import { usePanelHost } from '../host'
import type { CnFields } from '../symbol/watchlist-model'
import { cnFieldsOf, type CnNeeds } from './cn-columns'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { createSharedQuery } from '../symbol/shared-query'

// 自选 A 股列的取数（#2168）：按数据集的刷新间隔重取（快照 60 秒、涨停池按它声明的），只在这几列显示着或有范围筛选时才取
// （全市场快照五千多行，不为用不上的列取）。取不到写原因，不放假数据；哪个连接提供数据集同热门榜（datasetProvider，认「数据集来源」的选择）。
// 自选与各个品种详情要的是同一份：同一个数据集、同一个来源在一个刷新间隔里只取一次（shared-query.ts）。

/** why：这个数据集没取到的原因（取到了、没要的都没有）；格里的「—」悬停说它。 */
export type CnData = {
  status: 'off' | 'loading' | 'ready'
  byRef: ReadonlyMap<string, CnFields>
  why: { snapshot?: string; limitUp?: string }
}

const RETRY_MS = 30_000

const sharedQuery = createSharedQuery<DatasetTable>()

type Loaded = { key: string; rows: readonly Record<string, unknown>[]; asOf: number } | { key: string; error: string }

/** 取数失败时给人看的原因：服务给的原因文字，没有就是错误信息（品种详情的「财务」也用它）。 */
export function reasonText(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const reason = (error as { reason?: { text?: unknown } }).reason
    if (typeof reason?.text === 'string' && reason.text) return reason.text
    if (error instanceof Error && error.message) return error.message
  }
  return t`取数失败，服务没有说原因`
}

/** 取一个数据集（不要时 enabled 为 false，什么都不取）；换了数据源、数据集重来。 */
function useDataset(dataset: string, enabled: boolean) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  const auto = usePanelRefresh('columns')
  const provider = enabled ? datasetProvider(dataset, connections, choices) : null
  const source = provider?.source ?? null
  const key = `${dataset}|${source}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const currentProvider = useEffectEvent(() => datasetProvider(dataset, connections, choices))
  useEffect(() => {
    if (!enabled || !source) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      const current = currentProvider()
      if (!current) return
      const seconds = current.spec.refresh.kind === 'interval' ? current.spec.refresh.seconds : null
      // 共用的请求不跟着哪一个面板取消：面板关了只是不再理它的结果。
      sharedQuery(key, seconds === null ? 0 : seconds * 1000, () =>
        current.query(dataset, {}, new AbortController().signal),
      )
        .then((table) => {
          if (controller.signal.aborted) return
          setLoaded({ key, rows: table.rows, asOf: table.asOf })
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
  }, [dataset, enabled, source, key, service, auto])
  if (!enabled) return { status: 'off' as const }
  if (!provider) {
    const known = knownDataset(dataset)
    return {
      status: 'unavailable' as const,
      reason: known
        ? t`没有连接提供「${known.spec.name}」（${known.source} 里有，没连上或没就绪）`
        : t`没有连接提供数据集 ${dataset}`,
    }
  }
  if (loaded?.key !== key) return { status: 'loading' as const }
  return 'error' in loaded
    ? { status: 'unavailable' as const, reason: loaded.error }
    : { status: 'ready' as const, rows: loaded.rows, asOf: loaded.asOf }
}

/** 全市场快照的原始行与它的行情时刻（脚本扫描由快照推股本，#2846）；跟自选、品种详情共用同一份取数。 */
export type CnSnapshot =
  | { status: 'off' | 'loading' }
  | { status: 'unavailable'; reason: string }
  | { status: 'ready'; rows: readonly Record<string, unknown>[]; asOf: number }

export function useCnSnapshot(enabled: boolean): CnSnapshot {
  return useDataset('cn.snapshot', enabled)
}

/** 题材轮动矩阵与题材热点（题材升温退潮面板，#3145）：不带交易日（最近一个有数据的交易日），跟别的面板共用同一份取数。 */
export function useCnThemeDataset(dataset: 'cn.themeMatrix' | 'cn.themes', enabled: boolean): CnSnapshot {
  return useDataset(dataset, enabled)
}

/** 一只票今天的涨停原因（cn.limitUpReasons 里它那一行）：几天几板、首封时刻、原因（题材用「+」连）。 */
export type CnLimitUpReason = { reasons: string | null; streakLabel: string | null; firstSealedAt: number | null }
export type CnLimitUpInfo =
  | { status: 'off' | 'loading' }
  | { status: 'unavailable'; reason: string }
  /** row 是 null：表取到了，这只票不在里面（今天没有涨停）。 */
  | { status: 'ready'; row: CnLimitUpReason | null }

/** 品种详情的「涨停与题材」（#2468）：跟自选共用同一份取数（同一个数据集一个刷新间隔只取一次）。 */
export function useCnLimitUpInfo(symbol: string, enabled: boolean): CnLimitUpInfo {
  const table = useDataset('cn.limitUpReasons', enabled)
  return useMemo((): CnLimitUpInfo => {
    if (table.status !== 'ready') return table
    const row = table.rows.find((item) => item.symbol === symbol)
    if (!row) return { status: 'ready', row: null }
    const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
    return {
      status: 'ready',
      row: {
        reasons: text(row.reasons),
        streakLabel: text(row.streakLabel),
        firstSealedAt:
          typeof row.firstSealedAt === 'number' && Number.isFinite(row.firstSealedAt) ? row.firstSealedAt : null,
      },
    }
  }, [table, symbol])
}

export function useCnColumns(needs: CnNeeds): CnData {
  const snapshot = useDataset('cn.snapshot', needs.snapshot)
  const limitUp = useDataset('cn.limitUp', needs.limitUp)
  return useMemo((): CnData => {
    const off = snapshot.status === 'off' && limitUp.status === 'off'
    const pending = [snapshot, limitUp].some((part) => part.status === 'loading')
    const failed = (part: typeof snapshot) => (part.status === 'unavailable' ? part.reason : undefined)
    const why = { snapshot: failed(snapshot), limitUp: failed(limitUp) }
    const byRef = cnFieldsOf(
      snapshot.status === 'ready' ? snapshot.rows : null,
      limitUp.status === 'ready' ? limitUp.rows : null,
    )
    return { status: off ? 'off' : pending && byRef.size === 0 ? 'loading' : 'ready', byRef, why }
  }, [snapshot, limitUp])
}
