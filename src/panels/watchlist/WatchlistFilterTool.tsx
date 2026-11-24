// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connection'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useDirectory } from '../../connections/data-sources'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSymbols } from '../kit/watchlists'
import { rowBoard } from '../kit/watchlist-model'
import { filterEntries, filterLabel, filterValue, type FilterKind } from './watchlist-filters'

// 工具条上的一个筛选 chip：选项是这个列表里有的（资产类、市场类型要品种目录，没连上时列全部）。正筛着的 chip 亮起来。

export function WatchlistFilterTool({ ctx, kind }: { ctx: PanelContext; kind: FilterKind }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const refs = watchlistSymbols(resolveWatchlist(lists, ctx.settings.list))
  let present: string[] | null
  if (kind === 'venue') present = refs.flatMap((ref) => parseSymbolRef(ref).venue?.id ?? [])
  else if (directory?.status !== 'ready') present = null
  else
    present = refs.flatMap((ref) => {
      const instrument = directory.byRef.get(ref)
      if (!instrument) return []
      if (kind === 'board') return rowBoard(instrument) ?? []
      return [kind === 'product' ? instrument.product : instrument.category]
    })
  const unique = present && [...new Set(present)]
  const label = filterLabel(ctx, kind)
  const on = filterValue(ctx, kind) !== 'all'
  return (
    <DropdownTool
      className={`kc-tool-text${on ? ' is-on' : ''}`}
      title={t({ message: `筛选：${label}`, context: 'tooltip' })}
      label={
        <>
          {label}
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={filterEntries(ctx, kind, unique)}
    />
  )
}
