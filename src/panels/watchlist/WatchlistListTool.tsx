// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useRef, useState, type ChangeEvent } from 'react'
import { hotkeyKeys } from '../../hotkeys/match'
import { importWatchlistFile } from './import-file'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { BellPlus, Copy, Eraser, Flame, FolderOpen, ListPlus, Pencil, SeparatorHorizontal, Upload } from 'lucide-react'
import { resolveWatchlist, switcherOrder, userLists, watchlistSymbols, type Watchlist } from '../kit/watchlists'
import { hotListById, parseHot } from './hot-lists'
import { watchlistName } from '../kit/watchlist-name'
import { WatchlistListMarker } from './WatchlistListMarker'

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
  // 面板头上原地改名：菜单里点「改名」，列表名按钮换成输入框，回车或点别处存，Esc 放弃（原版改名要登录才点得到，未登录看不到；交互照 OpenTrader 的 watchlist-name-rename：Enter 存、Esc 放弃、失焦存）。
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')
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
  const asList = (list: {
    name: string
    autoName?: Parameters<typeof watchlistName>[0]['autoName']
    flag?: Watchlist['flag']
  }) => ({
    name: watchlistName(list),
    flag: list.flag,
  })
  const commitRename = () => {
    const name = draft.trim()
    setRenaming(false)
    if (name === '' || name === currentName) return
    const result = host.watchlistAction({ type: 'rename', list: current.id, name })
    if (!result.ok) ctx.openPanelDialog('listPrompt', { mode: 'notice', text: result.message ?? t`没改成` })
  }
  // 次序与图标照 TradingView 的列表名菜单（tradingview.com/chart，2026-11-11 实操，截图 .scratchpad/tv/22-listmenu.png）：
  // Add alert on the list / Make a copy / Rename / Add section / Clear list ‖ Create new list / Upload list ‖ Open list（Shift+W）。
  // 原版的 Share list 开关要登录（也是云端共享），不做。原版在 Upload 与 Open list 之间是「最近用过的列表」（带标记和收藏星，未登录看不到，照 OpenTrader 的 WatchlistMenu）；
  // 我们没有「最近用过」的记录，这一段列出全部列表（按收藏在前排好）。
  const entries: MenuEntry[] = [
    {
      type: 'item',
      label: current.alert ? t`列表提醒…（${current.alert.pct}%）` : t`在列表上添加提醒…`,
      icon: <BellPlus aria-hidden="true" />,
      disabled: current.deleted === true || hot !== null,
      onSelect: () => ctx.openPanelDialog('listAlert'),
    },
    {
      type: 'item',
      label: t`复制列表`,
      icon: <Copy aria-hidden="true" />,
      disabled: current.deleted === true,
      onSelect: duplicate,
    },
    {
      type: 'item',
      label: t`改名`,
      icon: <Pencil aria-hidden="true" />,
      // 旗标列表的名字跟着颜色，不能改。
      disabled: current.flag !== undefined || current.deleted === true || hot !== null,
      onSelect: () => {
        setDraft(currentName)
        setRenaming(true)
      },
    },
    {
      type: 'item',
      label: t`添加分组`,
      icon: <SeparatorHorizontal aria-hidden="true" />,
      disabled: current.deleted === true,
      onSelect: () => host.watchlistAction({ type: 'addSection', list: current.id }),
    },
    {
      type: 'item',
      label: t`清空列表…`,
      icon: <Eraser aria-hidden="true" />,
      disabled: watchlistSymbols(current).length === 0,
      onSelect: () => ctx.openPanelDialog('listPrompt', { mode: 'clear' }),
    },
    { type: 'separator' },
    {
      type: 'item',
      label: t`新建列表…`,
      icon: <ListPlus aria-hidden="true" />,
      onSelect: () => ctx.openPanelDialog('listPrompt', { mode: 'create' }),
    },
    {
      type: 'item',
      label: t`导入列表…`,
      icon: <Upload aria-hidden="true" />,
      onSelect: () => fileInput.current?.click(),
    },
    { type: 'separator' },
    ...switcherOrder(userLists(lists)).map((list): MenuEntry => ({
      type: 'item',
      label: watchlistName(list),
      icon: <WatchlistListMarker list={asList(list)} />,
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
    // 照 TradingView 列表名菜单里的「收藏与热门榜」：热门榜从工具条上的火苗挪到这里（工具条上的按钮还在，默认收起）。
    { type: 'item', label: t`热门榜…`, icon: <Flame aria-hidden="true" />, onSelect: () => ctx.openPanelDialog('hot') },
    {
      type: 'item',
      label: t`打开列表…`,
      icon: <FolderOpen aria-hidden="true" />,
      keys: hotkeyKeys('watchlist.openLists'),
      onSelect: () => ctx.openPanelDialog('lists'),
    },
  ]
  return (
    <>
      {renaming ? (
        <input
          className="kc-wl-rename"
          value={draft}
          maxLength={64}
          aria-label={t`列表的新名字`}
          ref={(element) => element?.select()}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitRename()
            else if (event.key === 'Escape') setRenaming(false)
            event.stopPropagation()
          }}
          onBlur={commitRename}
        />
      ) : (
        <DropdownTool
          className="kc-tool-text kc-wl-list-tool"
          title={
            hotName
              ? t({ message: `热门榜：${hotName}`, context: 'tooltip' })
              : t({ message: `列表：${currentName}`, context: 'tooltip' })
          }
          label={
            <>
              {!hotName && <WatchlistListMarker list={asList(current)} flagOnly />}
              <b>{hotName ?? currentName}</b>
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          entries={entries}
        />
      )}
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
