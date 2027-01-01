// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelHost } from '../kit/host'
import { openSymbolOnChart } from '../kit/symbol/open-symbol-on-chart'
import { homeList, isVirtualView, resolveWatchlist, type Watchlist } from '../kit/symbol/watchlists'
import type { PanelContext } from '../kit/types'

// 「全部」「未分组」是聚合视图，添加落在首个普通列表，搜索窗里还可换列表。
export function addWatchlistSymbols(ctx: PanelContext, lists: readonly Watchlist[]) {
  const id = ctx.settings.list
  const list = isVirtualView(id) ? homeList(lists) : resolveWatchlist(lists, id)
  ctx.openDialog({ type: 'instruments', mode: 'watchlist', list: list.id })
}

export function selectWatchlistSymbol(
  ctx: PanelContext,
  symbol: string,
  host?: Partial<Pick<PanelHost, 'store' | 'showAlertOnChart'>> | null,
) {
  const result = openSymbolOnChart(ctx, host, symbol)
  return result.ok ? null : result.message
}
