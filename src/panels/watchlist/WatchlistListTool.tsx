// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSymbols } from '../kit/watchlists'

// 列表选择（照 OpenMarket：控制条左上角的列表名就是选择器）：切到别的列表、新建、管理（改名、复制、清空、删除在管理窗里）。
// 「添加分组」照 TradingView 放在列表名的菜单里（Add section），加在列表最底下，品种拖进去。

export function WatchlistListTool({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const current = resolveWatchlist(lists, ctx.settings.list)
  const entries: MenuEntry[] = [
    ...lists.map((list): MenuEntry => ({
      type: 'item',
      label: list.name,
      hint: String(watchlistSymbols(list).length),
      checked: list.id === current.id,
      onSelect: () => ctx.dispatch({ type: 'set', key: 'list', value: list.id }),
    })),
    { type: 'separator' },
    {
      type: 'item',
      label: '添加分组',
      onSelect: () => host.watchlistAction({ type: 'addSection', list: current.id }),
    },
    { type: 'item', label: '新建列表…', onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: '管理列表…', onSelect: () => ctx.openPanelDialog('lists') },
  ]
  return (
    <DropdownTool
      className="kc-tool-text kc-wl-list-tool"
      title={`列表：${current.name}`}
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
