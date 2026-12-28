// SPDX-License-Identifier: AGPL-3.0-only
import { cnDay } from '@katanaview/market/cn-minichart'
import { t } from '@lingui/core/macro'
import { useEffect, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { serviceSources } from '../../connections/sources/service-sources'
import type { DataSource } from '../../connections/sources/source-types'
import { acquireMini, readMini, watchMini, type MiniKind } from './minichart-store'
import type { ViewWindow } from './view-window'

// 自选小图（#2978）两种格子共用的：取数的钩子、格子在表里的位置、指针的横向比例。

/** 格子在表里的位置：行在看得见的窗口里才挂图（view 是表的窗口，index 是行的 aria-rowindex），窗口外是空的占位。 */
export type MiniGate = { view: ViewWindow | null; index: number }

/** active 为真时要这只品种的柱（acquire），读缓存里的。 */
export function useMiniEntry(kind: MiniKind, source: DataSource | null, symbol: string, active: boolean) {
  useEffect(() => {
    if (!active || !source) return
    return acquireMini(kind, source, symbol)
  }, [kind, source, symbol, active])
  return useSyncExternalStore(
    (listener) => watchMini(kind, source, symbol, listener),
    () => readMini(kind, source, symbol),
  )
}

/** 取数失败、画着旧柱时的那句话（悬停与读屏名里用）；when 是手里最后一笔的时间。 */
export const staleNote = (error: string, when: string) =>
  t({ message: `这不是当前数据：取数失败（${error}）；最后一笔 ${when}`, context: 'tooltip' })

/** 除权日列表按「数据源 + 品种 + 当天」取一次；失败的不记，下次挂图再取。 */
const exDayRequests = new Map<string, Promise<readonly string[]>>()

/** 这只品种的除权除息日（cn.adjustFactors 的生效日）；null 是还没取到、取不到、或数据源没有这个数据集。 */
export function useExDays(source: DataSource | null, symbol: string, active: boolean): readonly string[] | null {
  const query = source ? serviceSources.query(source.id) : null
  const key = source ? `${source.id}|${symbol}|${cnDay(source.now())}` : ''
  const [loaded, setLoaded] = useState<{ key: string; days: readonly string[] } | null>(null)
  useEffect(() => {
    if (!active || !query) return
    let live = true
    let request = exDayRequests.get(key)
    if (!request) {
      request = query('cn.adjustFactors', { symbol }, new AbortController().signal).then((table) =>
        table.rows.map((row) => new Date(Number(row.date)).toISOString().slice(0, 10)),
      )
      exDayRequests.set(key, request)
      request.catch(() => exDayRequests.delete(key))
    }
    request.then(
      (days) => live && setLoaded({ key, days }),
      () => {},
    )
    return () => {
      live = false
    }
  }, [active, query, key, symbol])
  return loaded?.key === key ? loaded.days : null
}

/** 指针在图上的横向比例（0 到 1，按 [x0, 宽] 那一段算）。 */
export const fractionAt = (event: PointerEvent<SVGSVGElement>, x0: number, width: number) => {
  const box = event.currentTarget.getBoundingClientRect()
  return Math.min(1, Math.max(0, (event.clientX - box.left - x0) / Math.max(1, width - x0)))
}
