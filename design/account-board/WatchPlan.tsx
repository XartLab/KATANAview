// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type ReactNode } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Button } from '@katana-ui/react'
import { openSourceIds } from '../../src/connections/connect/connection'
import { useSearchDirectory } from '../../src/connections/sources/search-directory'
import { loadDirectory } from '../../src/connections/sources/data-sources'
import { watchlistName } from '../../src/panels/kit/symbol/watchlist-name'
import {
  homeList,
  isVirtualView,
  resolveWatchlist,
  toggleSymbol,
  watchlistSymbols,
} from '../../src/panels/kit/symbol/watchlists'
import { SymbolSearch } from '../../src/shell/menus/SymbolSearch'
import type { ConsoleController } from '../../src/workspace/store'
import './watch.css'

// OpenMarket WatchlistPane 单独管理名单。参考 2026-12-22 网页的工具条与表头，行交互沿用工作台。
export function WatchPlan({
  controller,
  ws,
  mode,
  render,
}: {
  controller: ConsoleController
  ws: string
  mode: string
  render: (add: (id?: string) => void) => ReactNode
}) {
  const [target, setTarget] = useState<string | null>(null)
  const [notice, tell] = useState('')
  const sources = useSelector(controller.store, (s) => openSourceIds(s.prefs.connections))
  const directory = useSearchDirectory(target !== null ? sources : [], target !== null)
  const lists = useSelector(controller.store, (s) => s.prefs.watchlists)
  const favorites = useSelector(controller.store, (s) => s.prefs.symbolFavorites)
  const selected = useSelector(
    controller.store,
    (s) => s.workspace.workspaces.find((w) => w.id === ws)?.layout.panes[0]?.widgets[0]?.config.settings.list,
  )
  const listId = target ?? selected
  const list = isVirtualView(listId) ? homeList(lists) : resolveWatchlist(lists, listId)
  const refs = watchlistSymbols(list)
  const toggle = (ref: string) => {
    const { action, done } = toggleSymbol(list, ref)
    const result = controller.watchlistAction(action)
    return result.message ?? done
  }
  const unavailable = () => {
    setTarget(null)
    tell('白板使用已连接的行情源。连接管理与公式请在工作台打开。')
  }
  const add = (id?: string) => {
    tell('')
    setTarget(id ?? list.id)
  }
  const standalone = mode === 'watch-plan'
  return (
    <div className={standalone ? 'kw-panel kw-list' : 'kw-panel'}>
      {render(add)}
      {standalone || refs.length === 0 ? (
        <div className="kw-footer">
          <Button size="sm" onClick={() => add()}>
            ＋ 添加品种
          </Button>
          <span role="status">{notice || watchlistName(list) + ' · ' + refs.length + ' 个品种'}</span>
          {standalone && (
            <a href="?solo=watch-plan" target="_blank" rel="noreferrer">
              放大 ↗
            </a>
          )}
        </div>
      ) : null}
      <SymbolSearch
        dialog={target !== null ? { type: 'instruments', mode: 'watchlist', list: list.id } : null}
        directory={directory}
        market="general"
        picked={new Set(refs)}
        lists={lists.map((l) => [l.id, watchlistName(l)] as const)}
        listId={list.id}
        onList={setTarget}
        favorites={favorites}
        onFavorite={(base) => controller.symbolFavoriteAction({ type: 'toggle', base })}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
        onConnect={unavailable}
        onAddConnection={unavailable}
        onFormula={unavailable}
        onRetry={(src) => loadDirectory(sources, true, src)}
        canCompare={false}
        onPick={toggle}
      />
    </div>
  )
}
