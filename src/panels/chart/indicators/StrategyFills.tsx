// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, SeriesMarker } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useThemeRevision } from '../../../styles/appearance'
import { reportState } from '../../kit/order/current-report'
import { token } from '../appearance/css-token'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { subscribeScripts } from '../../../analysis/script/study'
import { currentReplay, replayTime } from '../../../connections/sources/replay'
import { useTradeFocus, useReviewedRuns } from '../../kit/order/trade-focus'
import type { PanelContext } from '../../kit/types'
import { barOpenAt } from '../replay/replay'
import { setChartTradeLinks } from '../trade/trade-links'
import { protectionRails, railLayer, type ProtectionRail } from './protection-rails'
import {
  pineStrategyLayers,
  settledUntil,
  strategyMarkers,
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

export function StrategyFills({ api, ctx, replay }: { api: ChartApi | null; ctx: PanelContext; replay: boolean }) {
  const { workspaceId, instance, settings } = ctx
  const theme = useThemeRevision()
  const { i18n } = useLingui()
  const focus = useTradeFocus(workspaceId, instance.id)
  const runs = useReviewedRuns(ctx.workspaceId)
  const { run, selected = null } = strategyTradeSelection(runs, instance.id, instance.symbol, focus) ?? {}
  const edge = useChartEdge(api, ctx, replay)
  useEffect(() => {
    if (!api || settings.hideIndicators) return
    let markers: SeriesMarker[] = []
    const rails: ProtectionRail[] = []
    const colors = { up: token('--pnl-up', '#5bd36b'), down: token('--pnl-down', '#ff5a5a') }
    for (const item of runs) {
      if (item.chartId !== instance.id || item.status.kind !== 'done' || reportState(item, instance) !== 'current')
        continue
      if (!instance.config.layers.some((layer) => layer.id === item.layerId && !layer.hidden)) continue
      const { result } = item.status
      const trades = tradesUntil(result, item.times, edge)
      const fills = strategyMarkers(item.layerId, result.fills, trades, colors, edge?.time)
      if (!markers.length) markers = fills
      else for (const marker of fills) markers.push(marker)
      rails.push(...protectionRails(trades, colors, edge?.time, item === run ? selected : null))
      if (item === run && selected !== null)
        setChartTradeLinks(api, 'strategy', strategyTradeLinks(trades, selected, edge?.time))
    }
    api.setSeriesMarkers(markers)
    const detach = rails.length ? api.attachPrimitive(railLayer(rails)) : undefined
    return () => {
      detach?.()
      api.setSeriesMarkers([])
      setChartTradeLinks(api, 'strategy', [])
    }
  }, [api, runs, run, selected, instance, edge, settings.hideIndicators, theme, i18n.locale])
  return null
}
