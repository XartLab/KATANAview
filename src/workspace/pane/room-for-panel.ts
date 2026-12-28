// SPDX-License-Identifier: AGPL-3.0-only
import { addRootSplitLeaf, splitCells, splitLeaves } from './split-tree'
import { MAX_PANES, validId, type PaneId, type WorkspaceLayout } from '../model'
import type { PanelInstance } from '../../panels/kit/types'

// 新开的面板放哪（#2271 第 2 条）：「+ → 新面板」把面板加成目标格子的一个页签，格子多大它就多大。
// 分析组件、回测报告、研究白板这几种面板的主体是图或画布，塞进一个只有 1/5 屏高的格子里只露一条读数、图被截掉，要研究就得每次手动最大化。
// 照 OpenBB Workspace 往看板里加组件的做法（新组件占一个大格，不是缩在已有的角落里；2026-11-25 凭记忆，待核对），
// 这几种面板加进一个不够大的格子时，在工作区底边另切出一整条给它，高度占一半（比例是我们定的：至少一半高就是 issue 的要求，没有更细的依据）。
// 只管「往有面板的格子里加」：空格子填上就是它自己的位置；目标格子本来就够大（宽高都至少占工作区一半）照旧当页签。

/** 主体是图或画布的面板种类：加进小格子时要给它地方。 */
export const ROOMY_KINDS: ReadonlySet<string> = new Set(['analysis', 'backtest', 'whiteboard'])

/** 新开的这种面板要占的高度（占工作区的比例）；目标格子宽高低于它就另切一条。 */
export const ROOM_SHARE = 0.5

/** 一个窗格占整个工作区的宽高比例（0–1，不算分隔条）；窗格不在树里是 null。 */
export function paneShare(layout: WorkspaceLayout, paneId: PaneId): { width: number; height: number } | null {
  const at = splitLeaves(layout.tree).indexOf(paneId)
  const cell = at < 0 ? undefined : splitCells(layout.tree)[at]
  return cell ? { width: cell.width, height: cell.height } : null
}

/** 加这个面板要不要另切一条：是这几种面板、目标格子已经有面板、而且格子的宽或高不到工作区的一半。 */
export function needsRoom(layout: WorkspaceLayout, kind: string, paneId: PaneId): boolean {
  if (!ROOMY_KINDS.has(kind)) return false
  const pane = layout.panes.find((item) => item.id === paneId)
  const share = paneShare(layout, paneId)
  if (!pane || pane.widgets.length === 0 || !share) return false
  const epsilon = 1e-9
  return share.width < ROOM_SHARE - epsilon || share.height < ROOM_SHARE - epsilon
}

/**
 * 在工作区底边切出一条放这个面板（全宽、占 ROOM_SHARE 的高），焦点给它，取消最大化。
 * 不需要另切（needsRoom 为假）、窗格已到上限、新窗格 id 不合法或撞了，返回 null，由调用方照旧加成页签。
 */
export function placeWithRoom(
  layout: WorkspaceLayout,
  paneId: PaneId,
  widget: PanelInstance,
  newPaneId: PaneId,
): WorkspaceLayout | null {
  if (!needsRoom(layout, widget.kind, paneId)) return null
  if (layout.panes.length >= MAX_PANES || !validId(newPaneId) || layout.panes.some((pane) => pane.id === newPaneId))
    return null
  return {
    ...layout,
    panes: [...layout.panes, { id: newPaneId, widgets: [widget], activeWidgetIndex: 0 }],
    tree: addRootSplitLeaf(layout.tree, newPaneId, 'column', ROOM_SHARE),
    focusedPaneId: newPaneId,
    maximizedPaneId: null,
  }
}
