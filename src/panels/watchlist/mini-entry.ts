// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useEffect, useSyncExternalStore, type PointerEvent } from 'react'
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

/** 指针在图上的横向比例（0 到 1，按 [x0, 宽] 那一段算）。 */
export const fractionAt = (event: PointerEvent<SVGSVGElement>, x0: number, width: number) => {
  const box = event.currentTarget.getBoundingClientRect()
  return Math.min(1, Math.max(0, (event.clientX - box.left - x0) / Math.max(1, width - x0)))
}
