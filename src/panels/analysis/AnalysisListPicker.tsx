// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { activeTool } from '../../analysis/tools'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { WatchlistPicker } from '../kit/symbol/WatchlistPicker'

/** 工具按自选列表算时，选哪个列表（列表本身在自选面板里管）；别的工具不显示。 */
export function AnalysisListPicker({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  if (!activeTool(ctx.settings.tool, ctx.settings.definition, mine).keys.has('watchlist')) return null
  return <WatchlistPicker ctx={ctx} />
}
