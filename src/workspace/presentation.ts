// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from '../panels/kit/types'
import {
  MAX_WIDGETS_PER_PANE,
  updateLayout,
  type ConsoleWorkspace,
  type PaneId,
  type WorkspacePane,
  type WorkspaceState,
} from './model'

// 呈现区的布局规则（#2404；做法照彭博终端的「面板里的功能被替换、组件可锁定」，说明见 panels/kit/present.ts）。纯函数。
// 一个工作区最多一格是呈现区（pane.presentArea）；新的呈现替换带 presented 的面板，钉住会取消该格的呈现区标记。

/** 这个工作区的呈现区；没有设就是 null（呈现开浮窗）。 */
export const presentAreaOf = (workspace: ConsoleWorkspace): WorkspacePane | null =>
  workspace.layout.panes.find((pane) => pane.presentArea) ?? null

/** 呈现位上现在占着的面板（没有是 undefined）。 */
export const presentedWidget = (pane: WorkspacePane): PanelInstance | undefined =>
  pane.widgets.find((widget) => widget.presented)

/** 把一格设成呈现区（别的格子的取消）；on 为 false 是取消这一格。 */
export function setPresentArea(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  on: boolean,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    if (!layout.panes.some((pane) => pane.id === paneId)) return layout
    let changed = false
    const panes = layout.panes.map((pane) => {
      const want = on && pane.id === paneId
      if (Boolean(pane.presentArea) === want) return pane
      changed = true
      const { presentArea: _old, ...rest } = pane
      return want ? { ...rest, presentArea: true as const } : rest
    })
    return changed ? { ...layout, panes } : layout
  })
}

/**
 * 把 widget 呈现到这个工作区的呈现区：有占着呈现位的面板就在原位置替换它，否则就在这一格后面加一个标签。
 * 当前页签切到它，不抢焦点、不动别的格子。没有呈现区或这一格的标签满了返回 null。
 */
export function presentInto(state: WorkspaceState, workspaceId: string, widget: PanelInstance): WorkspaceState | null {
  const workspace = state.workspaces.find((item) => item.id === workspaceId)
  const area = workspace && presentAreaOf(workspace)
  if (!area) return null
  const slot = area.widgets.findIndex((item) => item.presented)
  if (slot < 0 && area.widgets.length >= MAX_WIDGETS_PER_PANE) return null
  const placed: PanelInstance = { ...widget, presented: true }
  return updateLayout(state, workspaceId, (layout) => ({
    ...layout,
    panes: layout.panes.map((pane) =>
      pane.id !== area.id
        ? pane
        : slot >= 0
          ? {
              ...pane,
              widgets: pane.widgets.map((item, index) => (index === slot ? placed : item)),
              activeWidgetIndex: slot,
            }
          : { ...pane, widgets: [...pane.widgets, placed], activeWidgetIndex: pane.widgets.length },
    ),
  }))
}

/** 锁定呈现位，保留原标签和活动索引。可在格子菜单里重新指定呈现区。 */
export function pinWidget(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  widgetId: string,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => ({
    ...layout,
    panes: layout.panes.map((pane) => {
      if (pane.id !== paneId) return pane
      const { presentArea: _area, ...rest } = pane
      return {
        ...rest,
        widgets: pane.widgets.map((widget) => {
          if (widget.id !== widgetId) return widget
          const { presented: _presented, ...pinned } = widget
          return pinned
        }),
      }
    }),
  }))
}
