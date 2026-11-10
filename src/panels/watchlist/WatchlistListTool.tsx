// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useRef, type ChangeEvent } from 'react'
import { hotkeyKeys } from '../../hotkeys/match'
import { importWatchlistFile } from './import-file'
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
  const fileInput = useRef<HTMLInputElement>(null)
  const duplicate = () => {
    const result = host.watchlistAction({ type: 'duplicate', list: current.id })
    if (result.ok && result.id) {
      ctx.dispatch({ type: 'set', key: 'list', value: result.id })
      ctx.dispatch({ type: 'set', key: 'hot', value: '' })
    } else ctx.openPanelDialog('listPrompt', { mode: 'notice', text: result.message ?? t`没复制成` })
  }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const outcome = await importWatchlistFile(host, file)
    if (outcome.id !== null) {
      ctx.dispatch({ type: 'set', key: 'list', value: outcome.id })
      ctx.dispatch({ type: 'set', key: 'hot', value: '' })
    }
    if (outcome.bad) ctx.openPanelDialog('listPrompt', { mode: 'notice', text: outcome.text })
  }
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
    // 照 TradingView 列表名菜单里的「收藏与热门榜」：热门榜从工具条上的火苗挪到这里（工具条上的按钮还在，默认收起）。
    { type: 'item', label: t`热门榜…`, onSelect: () => ctx.openPanelDialog('hot') },
    // 照 TradingView 列表名菜单（tradingview.com/chart，2026-11-11 实操）：复制、改名、清空、新建、导入，直接在这里做；
    // 「打开列表…」才是现在的管理窗（Shift+W）。
    { type: 'item', label: t`复制列表`, onSelect: duplicate },
    { type: 'item', label: t`改名…`, onSelect: () => ctx.openPanelDialog('listPrompt', { mode: 'rename' }) },
    {
      type: 'item',
      label: t`清空列表…`,
      disabled: watchlistSymbols(current).length === 0,
      onSelect: () => ctx.openPanelDialog('listPrompt', { mode: 'clear' }),
    },
    { type: 'item', label: t`新建列表…`, onSelect: () => ctx.openPanelDialog('listPrompt', { mode: 'create' }) },
    { type: 'item', label: t`导入列表…`, onSelect: () => fileInput.current?.click() },
    {
      type: 'item',
      label: t`打开列表…`,
      keys: hotkeyKeys('watchlist.openLists'),
      onSelect: () => ctx.openPanelDialog('lists'),
    },
  ]
  return (
    <>
      <DropdownTool
        className="kc-tool-text kc-wl-list-tool"
        title={
          hotName
            ? t({ message: `热门榜：${hotName}`, context: 'tooltip' })
            : t({ message: `列表：${currentName}`, context: 'tooltip' })
        }
        label={
          <>
            {!hotName && current.flag && <Flag className={`kc-flag-icon is-flag-${current.flag}`} aria-hidden="true" />}
            <b>{hotName ?? watchlistName(current)}</b>
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={entries}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".txt,text/plain"
        hidden
        aria-label={t`导入自选列表文件`}
        onChange={(event) => void importFile(event)}
      />
    </>
  )
}
