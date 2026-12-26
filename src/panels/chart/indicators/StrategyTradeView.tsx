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

/** 图走到哪一刻：回放时是最后一根的开盘时刻、现价和高低，平时是 null。回测的区间比回放的进度长，后面的成交要等走到了才画。 */
function useChartEdge(api: ChartApi | null, layers: readonly Layer[], replay: boolean) {
  const last = () => (replay ? api?.mainSeries().bars().at(-1) : undefined)
  // 逐项读成数：快照每次都是新对象会一直重画。
  const readTime = () => last()?.time ?? 0
  const readPrice = () => last()?.close ?? 0
  const readHigh = () => last()?.high ?? 0
  const readLow = () => last()?.low ?? 0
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
  const high = useSyncExternalStore(subscribe, readHigh, readHigh)
  const low = useSyncExternalStore(subscribe, readLow, readLow)
  return useMemo(() => (replay ? { time, price, high, low } : null), [replay, time, price, high, low])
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
    const shown = tradesUntil(run.status.result, run.times, edge)
    if (view === 'intervals') {
      return drawHoldingStrip(api, shown, selected, (index) => focusChartTrade(workspaceId, run, trades[index]))
    }
    const links = strategyTradeLinks(shown, selected, view === 'links' ? 'links' : 'price', until)
    if (!links.length) return
    setChartTradeLinks(api, 'strategy', links)
    return () => setChartTradeLinks(api, 'strategy', [])
  }, [api, view, run, trades, selected, workspaceId, edge, until])
  return null
}
