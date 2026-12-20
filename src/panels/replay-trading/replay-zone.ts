// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useReplay } from '../../connections/sources/data-sources'
import { resolveSettings } from '../kit/config'
import { usePanelHost, type HostWorkspaces } from '../kit/host'
import { chartZoneOf } from '../kit/drawing/chart-zone'
import { chartSpec } from '../chart/spec'
import { displayZone } from '../../time/current'
import { useDisplayZone } from '../../time/use-display-zone'
import type { DisplayZone } from '../../time/zone'

// 回放交易面板里的时刻用哪个时区（#253）：照图表时间轴的时区设置（跟随全局 / 交易所 / UTC / 本地），也就是回放控制条读数用的那个，两边才对得上。
// 看哪张图的设置：正在回放时是发起回放的那张图（控制条在它上面）；没在回放（结束后的结果弹窗、暂停着的列表）时是画着这个品种的图，
// 都找不到就用图表设置的默认值（跟随全局显示时区）。

/** 在这些工作区里找该看哪张图的时区设置。 */
export function replayZoneOf(
  workspaces: HostWorkspaces['workspaces'],
  owner: string | null,
  instrument: string | null,
  display: DisplayZone = displayZone(),
): DisplayZone {
  const charts = workspaces
    .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
    .filter((widget) => widget.kind === 'chart')
  const chart =
    (owner === null ? undefined : charts.find((widget) => widget.id === owner)) ??
    (instrument === null ? undefined : charts.find((widget) => widget.symbol === instrument)) ??
    charts[0]
  return chartZoneOf(
    resolveSettings(chartSpec, chart?.config.settings ?? {}),
    instrument ?? chart?.symbol ?? null,
    display,
  )
}

/** 按品种取时区的函数（列表里每个账户的品种可能不同）。 */
export function useReplayZoneFor(): (instrument: string | null) => DisplayZone {
  const host = usePanelHost()
  const owner = useReplay()?.owner ?? null
  const workspaces = useSelector(host.store, (state) => state.workspace.workspaces)
  const display = useDisplayZone()
  return (instrument) => replayZoneOf(workspaces, owner, instrument, display)
}

/** 这个品种的回放交易该用的时区。 */
export const useReplayZone = (instrument: string | null): DisplayZone => useReplayZoneFor()(instrument)
