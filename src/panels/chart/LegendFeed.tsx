// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore, type ReactNode } from 'react'
import { scriptRevision, subscribeScriptOutputs } from '../../analysis/script/study'
import type { LegendValues } from './LiveChart'
import { useLegendShown, type LegendStore } from './legend-store'

/**
 * 订阅图例读数的那一层：行情推来读数时只有它和它里面的内容重渲染，ChartBody 不动（#1417）。
 * live 为 false（没连接）时读数一律当作没有。
 * 指标脚本出错时图例要写原因，原因不在读数里：读数没变也不会通知，所以脚本结果每变一次这一层也重渲染一次。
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
  useSyncExternalStore(subscribeScriptOutputs, scriptRevision, scriptRevision)
  const shown = useLegendShown(store)
  return children(live ? shown : null)
}
