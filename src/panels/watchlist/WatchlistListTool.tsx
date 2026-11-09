// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { Flag } from 'lucide-react'
import { resolveWatchlist, switcherOrder, watchlistSymbols } from '../kit/watchlists'
import { hotListById, parseHot } from './hot-lists'
import { watchlistName } from '../kit/watchlist-name'

// 列表选择（照 OpenMarket：控制条左上角的列表名就是选择器）：切到别的列表、新建、管理（改名、复制、清空、删除在管理窗里）。
// 「添加分组」照 TradingView 放在列表名的菜单里（Add section），加在列表最底下，品种拖进去。
// 行尾的星收藏这个列表（照 TradingView 的 starred watchlists，#703），收藏的排在最前；旗标列表前面画那种颜色的旗。

export function WatchlistListTool({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const { i18n, t } = useLingui()
  const current = resolveWatchlist(lists, ctx.settings.list)
  // 显示着热门榜时，列表名换成榜单名，列表里没有勾选的项；选一个列表就回到自选。
  const hot = parseHot(ctx.settings.hot, ctx.settings.hotVenues)
  const hotName = hot ? i18n._(hotListById(hot.list)?.name ?? { id: hot.list }) : null
  const currentName = watchlistName(current)
  const entries: MenuEntry[] = [
    ...switcherOrder(lists).map((list): MenuEntry => ({
      type: 'item',
      label: watchlistName(list),
      icon: list.flag ? <Flag className={`kc-flag-icon is-flag-${list.flag}`} aria-hidden="true" /> : undefined,
      hint: String(watchlistSymbols(list).length),
      checked: hot === null && list.id === current.id,
      onSelect: () => {
        ctx.dispatch({ type: 'set', key: 'list', value: list.id })
        ctx.dispatch({ type: 'set', key: 'hot', value: '' })
      },
      favorite: {
        on: list.favorite === true,
        onToggle: () => host.watchlistAction({ type: 'favorite', list: list.id, on: list.favorite !== true }),
      },
    })),
    { type: 'separator' },
    {
      type: 'item',
      label: t`添加分组`,
      onSelect: () => host.watchlistAction({ type: 'addSection', list: current.id }),
    },
    {
      type: 'item',
      label: t`制作副本`,
      onSelect: () => {
        const copy = host.watchlistAction({ type: 'duplicate', list: current.id })
        if (copy.ok && copy.id) {
          ctx.dispatch({ type: 'set', key: 'list', value: copy.id })
          ctx.dispatch({ type: 'set', key: 'hot', value: '' })
        }
      },
    },
    { type: 'item', label: t`重命名…`, onSelect: () => ctx.openPanelDialog('lists', { intent: 'rename' }) },
    { type: 'item', label: t`清空列表…`, onSelect: () => ctx.openPanelDialog('lists', { intent: 'clear' }) },
    { type: 'item', label: t`新建列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`上传列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`管理列表…`, onSelect: () => ctx.openPanelDialog('lists') },
  ]
  return (
    <DropdownTool
      className="kc-tool-text kc-wl-list-tool"
      title={
        hotName
          ? t({ message: `热门榜：${hotName}`, context: 'tooltip' })
          : t({ message: `列表：${currentName}`, context: 'tooltip' })
      }
      label={
        <>
          <b>{hotName ?? watchlistName(current)}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={entries}
    />
  )
}
