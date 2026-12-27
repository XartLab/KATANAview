// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from '../../panels/kit/types'
import { MAX_PANES, type WorkspaceLayout, type WorkspacePane } from '../model'
import { removeSplitLeaf, replaceSplitLeaf, type SplitNode } from './split-tree'

function below(node: SplitNode, id: string): string | undefined {
  if (node.kind === 'pane') return
  const [a, b] = node.children
  if (node.axis === 'column' && a.kind === 'pane' && a.instanceId === id && b.kind === 'pane') return b.instanceId
  return below(a, id) ?? below(b, id)
}

export function reportChart(layout: WorkspaceLayout, paneId: string, chartId?: string) {
  const panes = layout.panes
  const preferred = panes.find((pane) => pane.id === paneId)
  const current = (pane: WorkspacePane) => pane.widgets[pane.activeWidgetIndex]
  if (!chartId && preferred && current(preferred)?.kind === 'chart') return current(preferred)
  if (!chartId) {
    const shown = panes.find((pane) => current(pane)?.kind === 'chart')
    if (shown) return current(shown)
  }
  return panes
    .flatMap((pane) => pane.widgets)
    .find((widget) => widget.kind === 'chart' && (!chartId || widget.id === chartId))
}

/** 保留已停好的比例和报告实例。关闭标签留下的空格直接复用。 */
export function dockBacktest(
  layout: WorkspaceLayout,
  chart: PanelInstance,
  report: PanelInstance,
): WorkspaceLayout | null {
  const source = layout.panes.find((pane) => pane.widgets.includes(report))
  const target = layout.panes.find((pane) => pane.widgets.includes(chart))!
  const lower = below(layout.tree, target.id)
  const slot = layout.panes.find((pane) => pane.id === lower && (pane === source || !pane.widgets.length))
  let tree = layout.tree
  let panes = layout.panes
  if (source && source !== slot) {
    if (source.widgets.length === 1) {
      tree = removeSplitLeaf(tree, source.id)
      panes = panes.filter((pane) => pane !== source)
    } else {
      const widgets = source.widgets.filter((widget) => widget !== report)
      const active = widgets.indexOf(source.widgets[source.activeWidgetIndex])
      panes = panes.map((pane) =>
        pane === source ? { ...pane, widgets, activeWidgetIndex: Math.max(0, active) } : pane,
      )
    }
  }
  const id = slot?.id ?? `p-${crypto.randomUUID()}`
  if (!slot) {
    if (panes.length >= MAX_PANES) return null
    tree = replaceSplitLeaf(tree, target.id, {
      kind: 'split',
      axis: 'column',
      ratio: 0.6,
      defaultRatio: 0.6,
      children: [
        { kind: 'pane', instanceId: target.id },
        { kind: 'pane', instanceId: id },
      ],
    })
    panes = [...panes, { id, widgets: [report], activeWidgetIndex: 0 }]
  }
  return {
    tree,
    // 加完策略即可继续拖图，第一次按下时不用再切换整个工作区的焦点。
    focusedPaneId: target.id,
    maximizedPaneId: null,
    panes: panes.map((pane) => {
      if (pane.id === target.id) return { ...pane, activeWidgetIndex: pane.widgets.indexOf(chart) }
      if (pane !== slot) return pane
      const widgets = pane === source ? pane.widgets : [report]
      return { ...pane, widgets, activeWidgetIndex: widgets.indexOf(report) }
    }),
  }
}
