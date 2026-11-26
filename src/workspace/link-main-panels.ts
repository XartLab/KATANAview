// SPDX-License-Identifier: AGPL-3.0-only
import { isBoardPanel } from '../analysis/board'
import { linkMainWidgets, type LinkMain } from '../panels/kit/link-main'
import type { PanelInstance } from '../panels/kit/types'
import { specFor } from '../panels/registry'
import type { WorkspacePane } from './model'

/** 这个面板的标题栏画得出品种框：工具条里有品种工具；分析面板里放着看板时没有（analysis/spec.tsx 的 notBoard）。 */
export const hasSymbolBlock = (widget: PanelInstance): boolean =>
  (specFor(widget.kind).tools ?? []).some((tool) => tool.id === 'symbol') &&
  !(widget.kind === 'analysis' && isBoardPanel(widget.config.settings))

/**
 * 画布上每个联动组的主面板（panels/kit/link-main.ts）。只看看得见的格子（最大化、窄屏时只有一格）里当前页签的面板，按格子放进来的先后。
 */
export function linkMainOf(panes: readonly WorkspacePane[], visiblePaneId: string | null): LinkMain {
  const shown = panes
    .filter((pane) => visiblePaneId === null || pane.id === visiblePaneId)
    .flatMap((pane) => pane.widgets[pane.activeWidgetIndex] ?? [])
  return linkMainWidgets(shown, hasSymbolBlock)
}
