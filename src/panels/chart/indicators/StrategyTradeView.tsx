// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useEffect } from 'react'
import { useStrategyRuns } from '../../kit/order/strategy-runs'
import { focusChartTrade, useTradeFocus } from '../../kit/order/trade-focus'
import type { PanelContext } from '../../kit/types'
import { setChartTradeLinks } from '../trade/trade-links'
import { drawHoldingStrip } from './holding-strip'
import { showStrategyMarkers, strategyTradeLinks, strategyTradeSelection } from './strategy-overlay'

export function StrategyTradeView({ api, ctx }: { api: ChartApi | null; ctx: PanelContext }) {
  const { workspaceId, instance, settings } = ctx
  const view = settings.strategyTradeView ?? 'price'
  const focus = useTradeFocus(workspaceId, instance.id)
  const runs = useStrategyRuns()
  const { run, trades, selected = null } = strategyTradeSelection(runs, instance.id, instance.symbol, focus) ?? {}

  useEffect(() => {
    if (api && view === 'markers') return showStrategyMarkers(api)
  }, [api, view])

  useEffect(() => {
    if (!api || !run || !trades || view === 'markers') return
    if (view === 'intervals') {
      return drawHoldingStrip(api, trades, selected, (index) => focusChartTrade(workspaceId, run, trades[index]))
    }
    const links = strategyTradeLinks(trades, selected, view === 'links' ? 'links' : 'price')
    if (!links.length) return
    setChartTradeLinks(api, 'strategy', links)
    return () => setChartTradeLinks(api, 'strategy', [])
  }, [api, view, run, trades, selected, workspaceId])
  return null
}
