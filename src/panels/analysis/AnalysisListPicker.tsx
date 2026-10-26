// SPDX-License-Identifier: AGPL-3.0-only
import { boundKeys } from '../../analysis/definition'
import { builtInTool } from '../../analysis/tools'
import type { PanelContext } from '../kit/types'
import { WatchlistPicker } from '../kit/WatchlistPicker'

/** 工具按自选列表算时，选哪个列表（列表本身在自选面板里管）；别的工具不显示。 */
export function AnalysisListPicker({ ctx }: { ctx: PanelContext }) {
  if (!boundKeys(builtInTool(ctx.settings.tool).definition).has('watchlist')) return null
  return <WatchlistPicker ctx={ctx} />
}
