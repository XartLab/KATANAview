// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { openSourceIds } from '../connections/connect/connection'
import { useBackgroundQuotes } from '../connections/sources/data-sources'
import { resolveView, watchlistSymbols } from '../panels/kit/symbol/watchlists'
import type { ConsoleWorkspace } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'

/** 前台自选由 WatchlistBody 订阅，其他分组和未打开的自选仍跟随增删。 */
export function WatchlistSubscriptions({
  controller,
  workspace,
}: {
  controller: ConsoleController
  workspace: ConsoleWorkspace
}) {
  const lists = useSelector(controller.store, (s) => s.prefs.watchlists)
  const connections = useSelector(controller.store, (s) => s.prefs.connections)
  const pending = new Set(lists.flatMap((list) => watchlistSymbols(list)))
  for (const pane of workspace.layout.panes) {
    const widget = pane.widgets[pane.activeWidgetIndex]
    if (widget?.kind !== 'watchlist') continue
    const { list, viewSort } = widget.config.settings
    for (const ref of watchlistSymbols(resolveView(lists, list, viewSort))) pending.delete(ref)
  }
  useBackgroundQuotes([...pending].sort(), openSourceIds(connections))
  return null
}
