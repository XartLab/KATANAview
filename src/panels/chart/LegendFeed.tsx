// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import type { LegendValues } from './LiveChart'
import { useLegendShown, type LegendStore } from './legend-store'

/**
 * 订阅图例读数的那一层：行情推来读数时只有它和它里面的内容重渲染，ChartBody 不动（#1417）。
 * live 为 false（没连接）时读数一律当作没有。
 */
export function LegendFeed({
  store,
  live,
  children,
}: {
  store: LegendStore
  live: boolean
  children: (values: LegendValues | null) => ReactNode
}) {
  const shown = useLegendShown(store)
  return children(live ? shown : null)
}
