// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'

// 点一行能不能在图上打开（#1744）：联动了就能（组里的图跟着换）；没联动要这个工作区里有图表（宿主把品种发给最近聚焦过的那张）。
export function useCanOpen(ctx: PanelContext): boolean {
  const host = usePanelHost()
  const hasChart = useSelector(host.store, (state) =>
    state.workspace.workspaces
      .find((item) => item.id === ctx.workspaceId)
      ?.layout.panes.some((pane) => pane.widgets.some((widget) => widget.kind === 'chart')),
  )
  return ctx.instance.group !== null || hasChart === true
}
