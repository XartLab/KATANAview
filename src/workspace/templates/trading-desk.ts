// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelKind } from '../../panels/catalog'
import type { ConsoleWorkspace } from '../model'

const REQUIRED_PANELS: readonly PanelKind[] = ['watchlist', 'orderBook', 'chart', 'orderTicket', 'accounts']

// #3033：旧三格与新四格含有相同的交易面板。改名、拖动或切换页签不改变交易入口。
export function isTradingDesk(workspace: ConsoleWorkspace): boolean {
  const kinds = new Set(workspace.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.kind)))
  return REQUIRED_PANELS.every((kind) => kinds.has(kind))
}
