// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, TradeLink } from '@katanaview/chart'

type Source = 'ledger' | 'strategy'
const layers = new WeakMap<ChartApi, Partial<Record<Source, readonly TradeLink[]>>>()

// 图表包接收整份连线。两路异步刷新时由同一个出口合并，避免晚来的空快照清掉另一层。
export function setChartTradeLinks(api: ChartApi, source: Source, links: readonly TradeLink[]) {
  const active = layers.get(api) ?? {}
  active[source] = links
  layers.set(api, active)
  api.setTradeLinks([...(active.ledger ?? []), ...(active.strategy ?? [])])
}
