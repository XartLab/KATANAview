// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PanelKind } from '../../panels/catalog'
import type { ActionResult, Settings } from '../../panels/kit/types'
import { MAX_PANES, MAX_WORKSPACES, addPaneWidget, type PaneId, type WorkspaceState } from '../../workspace/model'
import { openMenuPanel } from '../../workspace/open-menu-panel'
import type { ConsoleController } from '../../workspace/store'

// 格子满了的出路（#1668）：往一个已经放满页签的格子里再开面板，原来只说「这个格子放不下了」，没有下一步。
// 现在弹一条提示，带两个动作：「在新格子打开」（从这一格拆出一格放进去）、「新建工作区打开」。
// 格子数也满了（MAX_PANES）就拆不出新格子，只给新建工作区；工作区也满了（MAX_WORKSPACES）就只剩说一声。
// 两个动作都经 controller 现有的动作（splitPane、createWorkspace、addWidget、requestWorkspace），不另开旁路。
// 提示由外面的提示组件（AlertToasts）弹，这里只管算与做；就一个发、一个收，不进偏好、不存记录（同 connected-notice.ts）。

export type PaneFullOffer = {
  workspaceId: string
  paneId: PaneId
  kind: PanelKind
  settings?: Settings
  /** 从这一格拆得出新格子（工作区的格子还没到 MAX_PANES）。 */
  canSplit: boolean
  /** 还能新建工作区（没到 MAX_WORKSPACES）。 */
  canCreateWorkspace: boolean
}

/**
 * 这一格的页签是不是满了：拿格子里已有的一个面板再加一次，加不进去（布局原样返回）就是满了。
 * 页签上限由 model.ts 的 addPaneWidget 自己定，这里不再抄一份数字。
 */
export function paneIsFull(state: WorkspaceState, workspaceId: string, paneId: PaneId): boolean {
  const pane = state.workspaces.find((item) => item.id === workspaceId)?.layout.panes.find((item) => item.id === paneId)
  const sample = pane?.widgets[0]
  return sample !== undefined && addPaneWidget(state, workspaceId, paneId, sample) === state
}

/** 往这一格开面板被拒、原因是格子满了时，该给用户哪几条出路；不是满了（面板种类、设置不对）返回 null。 */
export function paneFullOffer(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  kind: PanelKind,
  settings?: Settings,
): PaneFullOffer | null {
  if (!paneIsFull(state, workspaceId, paneId)) return null
  const workspace = state.workspaces.find((item) => item.id === workspaceId)
  return {
    workspaceId,
    paneId,
    kind,
    ...(settings ? { settings } : {}),
    canSplit: (workspace?.layout.panes.length ?? MAX_PANES) < MAX_PANES,
    canCreateWorkspace: state.workspaces.length < MAX_WORKSPACES,
  }
}

type Listener = (offer: PaneFullOffer) => void
const listeners = new Set<Listener>()

/** 订阅；返回取消订阅。 */
export function onPaneFull(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 在这一格里新开一个面板；格子满了就弹提示给出路，返回 null（没加进去）。
 * 面板种类或设置不对导致的失败照旧只返回 null，不弹这条提示。
 * offered 给调用方用：true 表示已经弹了提示，调用方不必再写自己的失败说明。
 */
export function openPanel(
  controller: ConsoleController,
  workspaceId: string,
  paneId: PaneId,
  kind: PanelKind,
  settings?: Settings,
): { id: string | null; offered: boolean } {
  const id = openMenuPanel(controller, workspaceId, paneId, kind, settings)
  if (id !== null) return { id, offered: false }
  const offer = paneFullOffer(controller.store.state.workspace, workspaceId, paneId, kind, settings)
  if (!offer || listeners.size === 0) return { id: null, offered: false }
  for (const listener of listeners) listener(offer)
  return { id: null, offered: true }
}

/** 「在新格子打开」：从这一格往右拆出一格（拆分会让新格子拿到焦点），面板放进去。 */
export function openInNewPane(controller: ConsoleController, offer: PaneFullOffer): ActionResult {
  if (!controller.splitPane(offer.workspaceId, offer.paneId, 'right')) return { ok: false, message: t`拆不出新格子` }
  const workspace = controller.store.state.workspace.workspaces.find((item) => item.id === offer.workspaceId)
  const fresh = workspace?.layout.focusedPaneId
  if (!fresh || openMenuPanel(controller, offer.workspaceId, fresh, offer.kind, offer.settings) === null)
    return { ok: false, message: t`新格子拆出来了，面板没加进去` }
  return { ok: true }
}

/** 「新建工作区打开」：新建一个工作区，面板放进它聚焦的格子，再请这个窗口切过去（切不过去就把原因带回来）。 */
export async function openInNewWorkspace(controller: ConsoleController, offer: PaneFullOffer): Promise<ActionResult> {
  const id = controller.createWorkspace(`ws-${crypto.randomUUID()}`)
  if (id === null) return { ok: false, message: t`工作区开满了，新建不了` }
  const pane = controller.store.state.workspace.workspaces.find((item) => item.id === id)?.layout.focusedPaneId
  if (!pane || openMenuPanel(controller, id, pane, offer.kind, offer.settings) === null)
    return { ok: false, message: t`新工作区建好了，面板没加进去` }
  return controller.requestWorkspace(id)
}
