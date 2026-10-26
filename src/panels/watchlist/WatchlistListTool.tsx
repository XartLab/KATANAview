// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSymbols } from '../kit/watchlists'
import { hotListById, parseHot } from './hot-lists'

// 列表选择（照 OpenMarket：控制条左上角的列表名就是选择器）：切到别的列表、新建、管理（改名、复制、清空、删除在管理窗里）。

export function WatchlistListTool({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const { i18n } = useLingui()
  const current = resolveWatchlist(lists, ctx.settings.list)
  // 显示着热门榜时，列表名换成榜单名，列表里没有勾选的项；选一个列表就回到自选。
  const hot = parseHot(ctx.settings.hot, ctx.settings.hotVenues)
  const hotName = hot ? i18n._(hotListById(hot.list)?.name ?? { id: hot.list }) : null
  const entries: MenuEntry[] = [
    ...lists.map((list): MenuEntry => ({
      type: 'item',
      label: list.name,
      hint: String(watchlistSymbols(list).length),
      checked: hot === null && list.id === current.id,
      onSelect: () => {
        ctx.dispatch({ type: 'set', key: 'list', value: list.id })
        ctx.dispatch({ type: 'set', key: 'hot', value: '' })
      },
    })),
    { type: 'separator' },
    { type: 'item', label: '新建列表…', onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: '管理列表…', onSelect: () => ctx.openPanelDialog('lists') },
  ]
  return (
    <DropdownTool
      className="kc-tool-text kc-wl-list-tool"
      title={hotName ? `热门榜：${hotName}` : `列表：${current.name}`}
      label={
        <>
          <b>{hotName ?? current.name}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={entries}
    />
  )
}
