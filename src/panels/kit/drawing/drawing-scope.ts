// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing } from '@katanaview/chart'
import type { DrawingSync, PanelInstance } from '../types'

// 同步绘图的范围（#694）：布局内 = 本工作区；全局 = 所有开了全局同步的工作区。工作区模型（写入）与图表（读出）共用这一份。

type ScopeWorkspace = {
  id: string
  drawingSync?: Exclude<DrawingSync, 'off'>
  drawingsHeld?: boolean
  layout: { panes: readonly { widgets: readonly PanelInstance[] }[] }
}

// drawingsHeld：这个工作区在试穿中（ADR 0037），画的线接受前不出去，也不读别处的；全局同步当布局内用。
export function drawingScopeIds(workspaces: readonly ScopeWorkspace[], workspaceId: string): Set<string> {
  const home = workspaces.find((item) => item.id === workspaceId)
  if (!home?.drawingSync) return new Set()
  if (home.drawingSync === 'layout' || home.drawingsHeld) return new Set([workspaceId])
  const global = workspaces.filter((item) => item.drawingSync === 'global' && !item.drawingsHeld)
  return new Set(global.map((item) => item.id))
}

/**
 * 一张图上某个品种该显示的画图。自己存过（有这个品种的条目）就用自己的；没存过、又在同步范围里，用范围里别的图存下的那一份
 * （同步时范围里的图都是同一份）。这样同步打开后才加进来的图（新开、替换、拷过来）一开图就看到已有的画图，
 * 第一次在它上面画也是在这一份上加，不会拿只有新线的列表把别的图上的盖掉。返回的是存档里的原数组，引用稳定。
 */
export function sharedDrawings(
  workspaces: readonly ScopeWorkspace[],
  widgetId: string,
  symbol: string,
): readonly Drawing[] | undefined {
  let home: ScopeWorkspace | undefined
  let own: PanelInstance | undefined
  for (const workspace of workspaces)
    for (const pane of workspace.layout.panes)
      for (const widget of pane.widgets)
        if (widget.id === widgetId) {
          home = workspace
          own = widget
        }
  if (!home || !own) return undefined
  const mine = own.drawings?.[symbol]
  if (mine) return mine
  const scope = drawingScopeIds(workspaces, home.id)
  for (const workspace of workspaces) {
    if (!scope.has(workspace.id)) continue
    for (const pane of workspace.layout.panes)
      for (const widget of pane.widgets) {
        const list = widget.kind === 'chart' ? widget.drawings?.[symbol] : undefined
        if (list) return list
      }
  }
  return undefined
}
