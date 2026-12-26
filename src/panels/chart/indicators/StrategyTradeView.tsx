// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { subscribeScripts } from '../../../analysis/script/study'
import { currentReplay, replayTime } from '../../../connections/sources/replay'
import { focusChartTrade, useTradeFocus, useReviewedRuns } from '../../kit/order/trade-focus'
import type { PanelContext } from '../../kit/types'
import { barOpenAt } from '../replay/replay'
import { setChartTradeLinks } from '../trade/trade-links'
import { drawHoldingStrip } from './holding-strip'
import {
  pineStrategyLayers,
  settledUntil,
  showStrategyMarkers,
  strategyLayers,
  strategyTradeLinks,
  strategyTradeSelection,
  tradesUntil,
} from './strategy-overlay'

/** 图走到哪一刻：回放时是最后一根走完的柱和现价，平时是 null。回测的区间比回放的进度长，后面的成交要等走到了才画。 */
function useChartEdge(api: ChartApi | null, { instance: { config }, settings }: PanelContext, replay: boolean) {
  const { layers } = config
  const last = () => (replay ? api?.mainSeries().bars().at(-1) : undefined)
  // 逐项读成数：快照每次都是新对象会一直重画。
  const readTime = () => {
    const time = last()?.time
    const session = currentReplay()
    if (time === undefined || !session) return 0
    // 按笔数、成交量这些攒的柱什么时候收说不准，最后一根一律当还在走。
    const openNow = settings.barType === 'time' ? barOpenAt(settings, replayTime(session, Date.now())) : time
    return settledUntil(time, openNow)
  }
  const readPrice = () => last()?.close ?? 0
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

  const edge = useChartEdge(api, ctx, replay)
  const until = edge?.time

  useEffect(() => {
    if (api && view === 'markers') return showStrategyMarkers(api, until)
  }, [api, view, until])

  useEffect(() => {
    if (!api || run?.status.kind !== 'done' || !trades || view === 'markers') return
    const shown = tradesUntil(run.status.result, run.times, edge)
    if (view === 'intervals') {
      return drawHoldingStrip(api, shown, selected, (index) => focusChartTrade(workspaceId, run, trades[index]), until)
    }
    const links = strategyTradeLinks(shown, selected, view === 'links' ? 'links' : 'price', until)
    if (!links.length) return
    setChartTradeLinks(api, 'strategy', links)
    return () => setChartTradeLinks(api, 'strategy', [])
  }, [api, view, run, trades, selected, workspaceId, edge, until])
  return null
}
