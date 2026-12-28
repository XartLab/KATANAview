// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { scriptsRevision, subscribeScripts } from '../../../analysis/script/study'
import type { LegendValues } from '../LiveChart'
import { useLegendShown, type LegendStore } from './legend-store'

/**
 * 订阅图例读数的那一层：行情推来读数时只有它和它里面的内容重渲染，ChartBody 不动（#1417）。
 * live 为 false（没连接）时读数一律当作没有。
 * 指标脚本出错时图例要写原因，原因不在读数里：读数没变也不会通知，所以本图用到的脚本（scripts）的结果每变一次这一层重渲染一次；别的图的脚本变了不动它（#1511）。
 * scripts 要稳定（useMemo），它变了才重新订阅。
 */
export function LegendFeed({
  store,
  live,
  scripts,
  children,
}: {
  store: LegendStore
  live: boolean
  scripts: readonly string[]
  children: (values: LegendValues | null) => ReactNode
}) {
  const subscribe = useCallback((listener: () => void) => subscribeScripts(scripts, listener), [scripts])
  const revision = useCallback(() => scriptsRevision(scripts), [scripts])
  useSyncExternalStore(subscribe, revision, revision)
  const shown = useLegendShown(store)
  return children(live ? shown : null)
}
