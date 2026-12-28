// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from '../../panels/kit/types'
import { movePanel, type PaneId, type WorkspaceState } from '../model'
import type { DropZone } from '../pane/pane-drop'

/**
 * 从面板目录拖一个新面板落到某格的某个区（#2280）：跟拖已有面板（movePanel，#1840）是同一套五个落点、同一套放不放得下的判断。
 * 做法是先把新面板放进一个不在分格树里的临时格子，再从那里 movePanel 过去：临时格子随后就空了、被收掉，
 * 所以边区切开、中间并成标签、标签插在第几个、格子与标签的上限，全照 movePanel 走，不另写一份。放不下原样返回。
 */
export function placeNewPanel(
  state: WorkspaceState,
  workspaceId: string,
  widget: PanelInstance,
  targetPaneId: PaneId,
  zone: DropZone,
  newPaneId: PaneId,
  options: { size?: { width: number; height: number }; index?: number } = {},
): WorkspaceState {
  const staging = `${newPaneId}-new`
  const workspace = state.workspaces.find((item) => item.id === workspaceId)
  if (!workspace?.layout.panes.some((pane) => pane.id === targetPaneId)) return state
  const staged: WorkspaceState = {
    ...state,
    workspaces: state.workspaces.map((item) =>
      item === workspace
        ? {
            ...item,
            layout: {
              ...item.layout,
              panes: [...item.layout.panes, { id: staging, widgets: [widget], activeWidgetIndex: 0 }],
            },
          }
        : item,
    ),
  }
  const next = movePanel(staged, widget.id, targetPaneId, zone, newPaneId, options)
  return next === staged ? state : next
}
