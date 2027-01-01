// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelHost } from '../host'
import type { ActionResult, PanelContext } from '../types'

type ChartHost = Partial<Pick<PanelHost, 'store' | 'showAlertOnChart'>> | null | undefined

/** 当前工作区里有没有和这个面板在同一个联动组的图表。 */
export function hasSameGroupChart(ctx: Pick<PanelContext, 'instance' | 'workspaceId'>, host: ChartHost): boolean {
  const group = ctx.instance?.group
  if (group == null) return false
  const workspaces = host?.store?.get()?.workspace?.workspaces
  if (!workspaces) return false
  const workspace =
    workspaces.find((item) => item.id === ctx.workspaceId) ??
    workspaces.find((item) =>
      item.layout.panes.some((pane) => pane.widgets.some((widget) => widget.id === ctx.instance?.id)),
    )
  if (!workspace) return false
  return workspace.layout.panes.some((pane) =>
    pane.widgets.some((widget) => widget.kind === 'chart' && widget.group === group),
  )
}

/**
 * 统一「点一行看图」：有同组图表时只发 symbol 动作（不抢焦点、行为不变）；
 * 没有同组图表时先经 dispatch 校验并同步同组其余面板，再照提醒面板的做法把图打开到该品种（可选停在 at 时刻）。
 */
export function openSymbolOnChart(
  ctx: Pick<PanelContext, 'dispatch' | 'instance' | 'workspaceId'>,
  host: ChartHost,
  symbol: string,
  at?: number,
): ActionResult {
  if (hasSameGroupChart(ctx, host)) {
    if (ctx.instance?.symbol === symbol) return { ok: true }
    return ctx.dispatch({ type: 'symbol', symbol })
  }
  const changed = ctx.dispatch({ type: 'symbol', symbol })
  if (!changed.ok) return changed
  if (!host?.showAlertOnChart) return changed
  return host.showAlertOnChart(symbol, at)
}
