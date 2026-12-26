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
  tradesUntil,
} from './strategy-overlay'

/** 图走到哪一刻：回放时是最后一根的开盘时刻和现价，平时是 null。回测的区间比回放的进度长，后面的成交要等走到了才画。 */
function useChartEdge(api: ChartApi | null, layers: readonly Layer[], replay: boolean) {
  const last = () => (replay ? api?.mainSeries().bars().at(-1) : undefined)
  const [readTime, readPrice] = [() => last()?.time ?? 0, () => last()?.close ?? 0]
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
  const time = useSyncExternalStore(subscribe, readTime, readTime)
  const price = useSyncExternalStore(subscribe, readPrice, readPrice)
  return useMemo(() => (replay ? { time, price } : null), [replay, time, price])
}

export function StrategyTradeView({ api, ctx, replay }: { api: ChartApi | null; ctx: PanelContext; replay: boolean }) {
  const { workspaceId, instance, settings } = ctx
  const view = settings.strategyTradeView ?? 'price'
  const focus = useTradeFocus(workspaceId, instance.id)
  const runs = useReviewedRuns(ctx.workspaceId)
  const { run, trades, selected = null } = strategyTradeSelection(runs, instance.id, instance.symbol, focus) ?? {}

  const edge = useChartEdge(api, instance.config.layers, replay)
  const until = edge?.time

  useEffect(() => {
    if (api && view === 'markers') return showStrategyMarkers(api, until)
  }, [api, view, until])

  useEffect(() => {
    if (!api || run?.status.kind !== 'done' || !trades || view === 'markers') return
    if (view === 'intervals') {
      const shown = tradesUntil(run.status.result, run.times, edge)
      return drawHoldingStrip(api, shown, selected, (index) => focusChartTrade(workspaceId, run, trades[index]))
    }
    const links = strategyTradeLinks(trades, selected, view === 'links' ? 'links' : 'price', until)
    if (!links.length) return
    setChartTradeLinks(api, 'strategy', links)
    return () => setChartTradeLinks(api, 'strategy', [])
  }, [api, view, run, trades, selected, workspaceId, edge, until])
  return null
}
