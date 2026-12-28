// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from '../../panels/kit/types'
import type { WorkspaceLayout } from '../model'
import { record, type History } from './undo'

// 布局的撤销与重做（#2278）：每个工作区一份历史，只在内存里，不进存档。记的是改之前的整份布局（快照，不是命令），
// 做法跟面板的撤销（undo.ts，#696）一样：记新的一步清掉重做；同一个键一秒内连着改算一步（拖分割线），留最早的「改之前」。
// 参照：VS Code 的「View: Reset View Locations」、OKX 网页版的「重置布局」（2026-11-23 实操，见 #2278）只管恢复默认；
// 布局撤销的键按焦点分给图表或布局（见 hotkey-table.ts 的 workspace.undoLayout）。
//
// 换回时：格子、分割树取记下的；面板还在的用眼下那份（之后改的设置、指标、画图不被撤掉），已经没了的（关掉的格子与面板）
// 用记下的那份，设置一起回来。最大化、焦点是视图状态，不进历史：换回后留眼下的，格子不在了再退回记下的焦点、取消最大化。

export type LayoutHistory = History<WorkspaceLayout>

export const EMPTY_LAYOUT_HISTORY: LayoutHistory = { undo: [], redo: [], last: null }

/** 最多留 50 步（#2278 定的默认）：一步是整份布局（含面板设置），比面板撤销的一步重，所以比它的 100 步少。 */
const LIMIT = 50

/** 记一步：before 是改之前的布局；key 非空时一秒内同一个键连着改算一步（拖分割线用 `ratio:<路径>`）。 */
export function recordLayout(history: LayoutHistory, before: WorkspaceLayout, key: string, now: number): LayoutHistory {
  return record(history, before, key, now, LIMIT)
}

/** 把记下的布局换回来：结构取 saved，面板还在的取 now 里那份；焦点、最大化留 now 的（格子还在的话）。 */
export function restoredLayout(saved: WorkspaceLayout, now: WorkspaceLayout): WorkspaceLayout {
  const live = new Map<string, PanelInstance>()
  for (const pane of now.panes) for (const widget of pane.widgets) live.set(widget.id, widget)
  const panes = saved.panes.map((pane) => ({
    ...pane,
    widgets: pane.widgets.map((widget) => live.get(widget.id) ?? widget),
  }))
  const has = (id: string | null) => id !== null && panes.some((pane) => pane.id === id)
  return {
    panes,
    tree: saved.tree,
    focusedPaneId: has(now.focusedPaneId) ? now.focusedPaneId : saved.focusedPaneId,
    maximizedPaneId: has(now.maximizedPaneId) ? now.maximizedPaneId : null,
  }
}

/** 撤销或重做一步：返回换回后的布局与新的历史；眼下的布局存进另一个栈。没有可撤的返回 null。 */
export function stepLayout(
  history: LayoutHistory,
  direction: 'undo' | 'redo',
  now: WorkspaceLayout,
): { history: LayoutHistory; layout: WorkspaceLayout } | null {
  const from = direction === 'undo' ? history.undo : history.redo
  const saved = from.at(-1)
  if (!saved) return null
  const rest = from.slice(0, -1)
  return {
    layout: restoredLayout(saved, now),
    history:
      direction === 'undo'
        ? { undo: rest, redo: [...history.redo, now], last: null }
        : { undo: [...history.undo, now].slice(-LIMIT), redo: rest, last: null },
  }
}
