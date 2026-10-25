// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { activeTool } from '../../analysis/tools'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSymbols } from '../kit/watchlists'

/** 工具按自选列表算时，选哪个列表（列表本身在自选面板里管）；别的工具不显示。 */
export function AnalysisListPicker({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  if (!activeTool(ctx.settings.tool, ctx.settings.definition, mine).keys.has('watchlist')) return null
  const current = resolveWatchlist(lists, ctx.settings.list)
  const entries: MenuEntry[] = lists.map((list) => ({
    type: 'item',
    label: list.name,
    hint: String(watchlistSymbols(list).length),
    checked: list.id === current.id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'list', value: list.id }),
  }))
  return (
    <DropdownTool
      className="kc-tool-text"
      title={`自选列表：${current.name}`}
      label={
        <>
          <b>{current.name}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={entries}
    />
  )
}
