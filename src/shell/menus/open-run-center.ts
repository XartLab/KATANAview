// SPDX-License-Identifier: AGPL-3.0-only
import { openPanels } from '../../panels/catalog-view'
import type { PaneId } from '../../workspace/model'
import type { SplitNode } from '../../workspace/pane/split-tree'
import type { ConsoleController } from '../../workspace/store'
import { openPanel } from '../workspace/pane-full-notice'

/** 占地最大的那一格：运行中心要放实例表，放进下单那种窄列里看不全。 */
function largestPane(node: SplitNode, area = 1): { id: PaneId; area: number } {
  if (node.kind === 'pane') return { id: node.instanceId, area }
  const [first, second] = node.children
  const left = largestPane(first, area * node.ratio)
  const right = largestPane(second, area * (1 - node.ratio))
  return right.area > left.area ? right : left
}

/**
 * 顶栏「运行中心」点下去：开着就跳过去（先看眼前这个工作区，再按标签次序），没开就放进最大的一格。
 * 返回要切到的工作区。
 */
export function openRunCenter(controller: ConsoleController, workspaceId: string): string {
  const { workspaces } = controller.store.state.workspace
  const ordered = [...workspaces].sort((a, b) => Number(b.id === workspaceId) - Number(a.id === workspaceId))
  for (const { id, layout } of ordered) {
    const at = openPanels(layout.panes).get('runCenter')
    if (!at) continue
    if (layout.maximizedPaneId !== null && layout.maximizedPaneId !== at.paneId)
      controller.maximizePane(id, layout.maximizedPaneId)
    controller.selectWidgetTab(id, at.paneId, at.index)
    return id
  }
  const layout = ordered[0]?.id === workspaceId ? ordered[0].layout : null
  if (layout) openPanel(controller, workspaceId, layout.maximizedPaneId ?? largestPane(layout.tree).id, 'runCenter')
  return workspaceId
}
