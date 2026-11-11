// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from './host'
import { DropdownTool } from './MenuEntries'
import type { MenuEntry, PanelContext } from './types'
import { resolveWatchlist, userLists, watchlistSymbols } from './watchlists'
import { watchlistName } from './watchlist-name'

/** 工具条上选「显示哪个自选列表」（设置 list；列表本身在自选面板里管）。分析组件、跑马灯共用。 */
export function WatchlistPicker({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const current = resolveWatchlist(lists, ctx.settings.list)
  const entries: MenuEntry[] = userLists(lists).map((list) => ({
    type: 'item',
    label: watchlistName(list),
    hint: String(watchlistSymbols(list).length),
    checked: list.id === current.id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'list', value: list.id }),
  }))
  return (
    <DropdownTool
      className="kc-tool-text"
      title={t({ message: `自选列表：${watchlistName(current)}`, context: 'tooltip' })}
      label={
        <>
          <b>{watchlistName(current)}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={entries}
    />
  )
}
