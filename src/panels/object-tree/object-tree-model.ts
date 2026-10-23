// SPDX-License-Identifier: AGPL-3.0-only
import type { HostWorkspaces } from '../kit/host'
import type { PanelInstance } from '../kit/types'

// 对象树面板跟哪张图（照 TradingView 右侧栏的 Object tree 跟着当前图）：同一工作区里的图表；
// 对象树进了联动组就只看同组的图，没进组就是工作区里所有的图。有几张时由面板上的下拉选，默认第一张。

export function targetCharts(
  workspaces: HostWorkspaces,
  workspaceId: string,
  self: Pick<PanelInstance, 'group'>,
): PanelInstance[] {
  const workspace = workspaces.workspaces.find((entry) => entry.id === workspaceId)
  if (!workspace) return []
  return workspace.layout.panes
    .flatMap((pane) => pane.widgets)
    .filter((widget) => widget.kind === 'chart' && (self.group === null || widget.group === self.group))
}

/** 选中的那张还在候选里就用它，否则用第一张；一张都没有是 null。 */
export function pickChart(charts: readonly PanelInstance[], chosen: string | null): PanelInstance | null {
  return charts.find((chart) => chart.id === chosen) ?? charts[0] ?? null
}
