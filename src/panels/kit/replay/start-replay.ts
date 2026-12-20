// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PanelHost } from '../host'
import { currentMode, enterReplayMode } from './replay-mode'
import type { ActionResult } from '../types'

// 别的面板（账户、下单面板的空态）里的「开始回放」：回放总是从一张图发起的（图表工具条的回放钮），这里替用户走同一条路——
// 找到工作区里的第一张图表，切到它，进回放模式、等用户点一根 K 线作起点。不另开一套回放，也不绕过图表。
// 图表还没有品种就只切过去（它的空态会引导连接和选品种），返回失败说明原因；已经有一张图在回放模式里就只切到那张图。

export function startReplayFromPanel(host: Pick<PanelHost, 'store' | 'showPanel'>, workspaceId: string): ActionResult {
  const workspace = host.store.get().workspace.workspaces.find((item) => item.id === workspaceId)
  const chart = workspace?.layout.panes.flatMap((pane) => pane.widgets).find((widget) => widget.kind === 'chart')
  const shown = host.showPanel('chart')
  if (!shown.ok) return shown
  const running = currentMode()
  if (running) return { ok: true }
  if (!chart || chart.symbol === null) return { ok: false, message: t`先在图表里选好品种，再开始回放` }
  enterReplayMode(chart.id)
  return { ok: true }
}
