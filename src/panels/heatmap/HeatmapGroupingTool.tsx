// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { GroupingTool } from '../kit/toolbar/GroupingTool'
import { FIELD_GROUPING_SHARE } from '../kit/toolbar/grouping'
import type { PanelContext } from '../kit/types'
import { heatmapSteps } from './heatmap-bridge'

/** 热力图的价位合并：成交量场自动时显示按 K 线挑出的那一档（画家回报的），挂单照通用的。 */
export function HeatmapGroupingTool({ ctx }: { ctx: PanelContext }) {
  const picked = useSelector(heatmapSteps, (state) => state[ctx.instance.id] ?? null)
  const field = ctx.settings.source === 'volumeField'
  return <GroupingTool ctx={ctx} autoStep={field ? picked : null} share={field ? FIELD_GROUPING_SHARE : undefined} />
}
