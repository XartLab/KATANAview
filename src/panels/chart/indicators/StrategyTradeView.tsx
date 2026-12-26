// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { subscribeScripts } from '../../../analysis/script/study'
import { focusChartTrade, useTradeFocus, useReviewedRuns } from '../../kit/order/trade-focus'
import type { Layer, PanelContext } from '../../kit/types'
import { setChartTradeLinks } from '../trade/trade-links'
import { drawHoldingStrip } from './holding-strip'
import {
  pineStrategyLayers,
  showStrategyMarkers,
  strategyLayers,
  strategyTradeLinks,
  strategyTradeSelection,
} from './strategy-overlay'

/** 图走到哪一刻：回放时是最后一根的开盘时刻，平时不限。回测的区间比回放的进度长，后面的成交要等走到了才画。 */
function useChartEdge(api: ChartApi | null, layers: readonly Layer[], replay: boolean) {
  const read = () => (replay ? (api?.mainSeries().bars().at(-1)?.time ?? 0) : Number.POSITIVE_INFINITY)
  const scripts = useMemo(
    () =>
      replay
        ? [
            ...strategyLayers(layers).map(({ layer }) => layer.script!),
            ...pineStrategyLayers(layers).map(({ source }) => source),
          ]
        : [],
    [layers, replay],
  )
  const subscribe = useCallback((listener: () => void) => subscribeScripts(scripts, listener), [scripts])
  return useSyncExternalStore(subscribe, read, read)
}

export function StrategyTradeView({ api, ctx, replay }: { api: ChartApi | null; ctx: PanelContext; replay: boolean }) {
  const { workspaceId, instance, settings } = ctx
  const view = settings.strategyTradeView ?? 'price'
  const focus = useTradeFocus(workspaceId, instance.id)
  const runs = useReviewedRuns(ctx.workspaceId)
  const { run, trades, selected = null } = strategyTradeSelection(runs, instance.id, instance.symbol, focus) ?? {}

  const edge = useChartEdge(api, instance.config.layers, replay)

  useEffect(() => {
    if (api && view === 'markers') return showStrategyMarkers(api, edge)
  }, [api, view, edge])

  useEffect(() => {
    if (!api || !run || !trades || view === 'markers') return
    if (view === 'intervals') {
      return drawHoldingStrip(api, trades, selected, (index) => focusChartTrade(workspaceId, run, trades[index]))
    }
    const links = strategyTradeLinks(trades, selected, view === 'links' ? 'links' : 'price', edge)
    if (!links.length) return
    setChartTradeLinks(api, 'strategy', links)
    return () => setChartTradeLinks(api, 'strategy', [])
  }, [api, view, run, trades, selected, workspaceId, edge])
  return null
}
