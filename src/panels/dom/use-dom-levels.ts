// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { usePanelHost } from '../kit/host'
import { symbolLevels, type SymbolLevel } from '../kit/symbol-levels'

/**
 * 盘口这个品种的告警与图上的水平线（#741），经宿主读：告警簿（全局）与当前工作区里的图表。
 * 选的都是状态里本来就稳定的引用（告警数组、工作区列表），换了才重算。
 * alertColor 是设置里改过的告警线色（同图上告警线，use-alert-lines.ts）；没改过是 null，用主题的告警色。
 */
export function useDomLevels(
  symbol: string,
  workspaceId: string,
): { levels: SymbolLevel[]; alertColor: string | null } {
  const host = usePanelHost()
  const alerts = useSelector(host.store, (state) => state.prefs.alerts.alerts)
  const workspaces = useSelector(host.store, (state) => state.workspace.workspaces)
  const alertColor = useSelector(host.store, (state) => state.prefs.alertPrefs.lineColor ?? null)
  const levels = useMemo(() => {
    const workspace = workspaces.find((item) => item.id === workspaceId)
    const widgets = workspace ? workspace.layout.panes.flatMap((pane) => pane.widgets) : []
    return symbolLevels(symbol, alerts, widgets)
  }, [symbol, alerts, workspaces, workspaceId])
  return { levels, alertColor }
}
