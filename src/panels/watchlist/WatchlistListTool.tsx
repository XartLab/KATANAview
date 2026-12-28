// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { Flag } from 'lucide-react'
import {
  ALL_VIEW,
  FLAG_COLORS,
  UNGROUPED_VIEW,
  isVirtualView,
  listColor,
  resolveView,
  switcherOrder,
  virtualWatchlist,
  watchlistSymbols,
  type VirtualView,
  type Watchlist,
} from '../kit/symbol/watchlists'
import { hotListById, parseHot } from './hot-lists'
import { listColorName, watchlistName } from '../kit/symbol/watchlist-name'

// 列表选择（照 OpenMarket：控制条左上角的列表名就是选择器）：切到别的列表、新建、管理（改名、复制、清空、删除在管理窗里）。
// 「添加分组」照 TradingView 放在列表名的菜单里（Add section），加在列表最底下，品种拖进去。
// 行尾的星收藏这个列表（照 TradingView 的 starred watchlists，#703），收藏的排在最前；旗标列表前面画那种颜色的旗。
// 最上面是「全部」「未分组」两个视图（W12，照 TSP 的两个固定页签），跟列表之间一道分隔线；有颜色的列表前面画那个颜色的小圆点，
// 「列表颜色」给正在看的列表设颜色（旗标列表的颜色跟着旗，不出这一项）。

const dot = (list: Watchlist) => {
  const color = listColor(list)
  if (!color) return undefined
  return list.flag ? (
    <Flag className={`kc-flag-icon is-flag-${color}`} aria-hidden="true" />
  ) : (
    <i className={`kc-list-dot is-flag-${color}`} aria-hidden="true" />
  )
}

export function WatchlistListTool({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const { i18n, t } = useLingui()
  const current = resolveView(lists, ctx.settings.list)
  const virtual = isVirtualView(current.id)
  // 显示着热门榜时，列表名换成榜单名，列表里没有勾选的项；选一个列表就回到自选。
  const hot = parseHot(ctx.settings.hot, ctx.settings.hotVenues)
  const hotName = hot ? i18n._(hotListById(hot.list)?.name ?? { id: hot.list }) : null
  const currentName = watchlistName(current)
  const show = (id: string) => {
    ctx.dispatch({ type: 'set', key: 'list', value: id })
    ctx.dispatch({ type: 'set', key: 'hot', value: '' })
  }
  const viewEntry = (view: VirtualView): MenuEntry => {
    const shown = virtualWatchlist(lists, view, null)
    return {
      type: 'item',
      label: watchlistName(shown),
      hint: String(watchlistSymbols(shown).length),
      checked: hot === null && current.id === view,
      onSelect: () => show(view),
    }
  }
  const color = virtual ? null : listColor(current)
  const entries: MenuEntry[] = [
    viewEntry(ALL_VIEW),
    viewEntry(UNGROUPED_VIEW),
    { type: 'separator' },
    ...switcherOrder(lists).map((list): MenuEntry => ({
      type: 'item',
      label: watchlistName(list),
      icon: dot(list),
      hint: String(watchlistSymbols(list).length),
      checked: hot === null && list.id === current.id,
      onSelect: () => show(list.id),
      favorite: {
        on: list.favorite === true,
        onToggle: () => host.watchlistAction({ type: 'favorite', list: list.id, on: list.favorite !== true }),
      },
    })),
    { type: 'separator' },
    ...(virtual || current.flag
      ? []
      : [
          {
            type: 'submenu',
            label: t`列表颜色`,
            entries: [
              {
                type: 'item',
                label: t`无颜色`,
                icon: <i className="kc-list-dot is-none" aria-hidden="true" />,
                checked: color === null,
                onSelect: () => setColor(null),
              },
              { type: 'separator' },
              ...FLAG_COLORS.map((item): MenuEntry => ({
                type: 'item',
                label: listColorName(item),
                icon: <i className={`kc-list-dot is-flag-${item}`} aria-hidden="true" />,
                checked: color === item,
                onSelect: () => setColor(item),
              })),
            ],
          } satisfies MenuEntry,
        ]),
    {
      type: 'item',
      label: t`添加分组`,
      disabled: virtual,
      hint: virtual ? t`先切到一个列表` : undefined,
      onSelect: () => host.watchlistAction({ type: 'addSection', list: current.id }),
    },
    { type: 'item', label: t`新建列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`管理列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`导入 A 股自选…`, onSelect: () => ctx.openPanelDialog('import') },
  ]
  function setColor(next: (typeof FLAG_COLORS)[number] | null) {
    host.watchlistAction({ type: 'color', list: current.id, color: next })
  }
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
          {!hotName && color && <i className={`kc-list-dot is-flag-${color}`} aria-hidden="true" />}
          <b>{hotName ?? currentName}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={entries}
    />
  )
}
