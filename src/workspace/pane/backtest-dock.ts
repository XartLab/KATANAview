// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from '../../panels/kit/types'
import { MAX_PANES, MAX_WIDGETS_PER_PANE, type WorkspaceLayout, type WorkspacePane } from '../model'
import { replaceSplitLeaf, splitLeaves, type SplitNode } from './split-tree'

function below(node: SplitNode, id: string): string | undefined {
  if (node.kind === 'pane') return
  const [a, b] = node.children
  if (node.axis === 'column' && b.kind === 'pane' && splitLeaves(a).includes(id)) return b.instanceId
  return below(a, id) ?? below(b, id)
}

/** 首屏交易台右栏的上格（盘口那一格；下面是下单）。自定义分格、已有编辑器不在这里重新安排。 */
export function editorRail({ tree, panes }: WorkspaceLayout, chartPane: string) {
  if (tree.kind !== 'split' || tree.axis !== 'row') return
  const [left, right] = tree.children
  const top = right.kind === 'split' && right.axis === 'column' ? right.children[0] : right
  if (top.kind !== 'pane' || !splitLeaves(left).includes(chartPane)) return
  return panes.find(
    (p) => p.id === top.instanceId && (!p.widgets.length || p.widgets.some((w) => w.kind === 'orderBook')),
  )
}

function makeReportRoom(layout: WorkspaceLayout, chartPane: string, lower: WorkspacePane): SplitNode {
  const { tree } = layout
  const rail = editorRail(layout, chartPane)
  if (
    tree.kind !== 'split' ||
    tree.ratio !== tree.defaultRatio ||
    rail?.widgets
      .filter((w) => w.kind !== 'editor')
      .map((w) => w.kind)
      .join() !== 'orderBook,trades,watchlist'
  )
    return tree
  const [left, right] = tree.children
  if (
    left.kind !== 'split' ||
    left.axis !== 'column' ||
    left.ratio !== left.defaultRatio ||
    left.children[0].kind !== 'pane' ||
    left.children[0].instanceId !== chartPane ||
    lower.widgets.length !== 1 ||
    lower.widgets[0].kind !== 'accounts'
  )
    return tree
  return { ...tree, children: [{ ...left, ratio: 0.55 }, right] }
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
  // 已经拖到别处的报告只选中。只有与供数图同格时才必须拆开。
  const slot =
    source && source !== target
      ? source
      : layout.panes.find(
          (pane) =>
            pane.id === lower &&
            (!pane.widgets.length ||
              (pane.widgets.length < MAX_WIDGETS_PER_PANE && pane.widgets.some((w) => w.kind === 'accounts'))),
        )
  let tree = !source && slot ? makeReportRoom(layout, target.id, slot) : layout.tree
  let panes = layout.panes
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
      if (pane === target) {
        const widgets = source === pane ? pane.widgets.filter((w) => w !== report) : pane.widgets
        return { ...pane, widgets, activeWidgetIndex: widgets.indexOf(chart) }
      }
      if (pane !== slot) return pane
      const widgets = pane === source ? pane.widgets : [report, ...pane.widgets]
      return { ...pane, widgets, activeWidgetIndex: widgets.indexOf(report) }
    }),
  }
}
