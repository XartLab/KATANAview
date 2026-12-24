// SPDX-License-Identifier: AGPL-3.0-only
import { resolveInputs, type ChartApi } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo } from 'react'
import { toBacktest } from '../../../analysis/pine/strategy'
import { pineError, pineKind, pineStrategyResult, pineStudy, pineTitle } from '../../../analysis/pine/study'
import { subscribeScripts } from '../../../analysis/script/study'
import { currentInterval } from '../timeframe/timeframes'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { publishStrategyRun, pruneStrategyRuns } from '../../kit/order/strategy-runs'
import type { PanelContext } from '../../kit/types'
import { token } from '../appearance/css-token'
import { intervalCadence, setStrategyMarkers, strategyMarkers } from './strategy-overlay'
import { pineSource } from './studies'

// 图上的 Pine 策略（#2151 第 2 步）：声明里写了 strategy() 的 Pine 图层，回测跟指标一起在 Worker 里的引擎算完（不下单、不碰任何账户；
// 只在图上回测）。算完的结果译成策略报告的形状登进 kit/strategy-runs，「回测」面板出报告，成交画成序列标记（同本机服务那一路的画法）。
// 结果跟着指标走：K 线或参数变了，指标重算完会通知，这里读最新的；算着的时候旧报告留着（没有「正在回测」那一态：Worker 里一般几百毫秒）。

export function PineStrategyOverlay({ api, ctx, symbol }: { api: ChartApi | null; ctx: PanelContext; symbol: string }) {
  const { t } = useLingui()
  const chartId = ctx.instance.id
  const resolved = useResolvedSymbol(symbol, chartId)
  const symbolName = resolved.state === 'ready' ? resolved.instrument.name : undefined
  const interval = currentInterval(ctx.settings)
  const intervalKey = JSON.stringify(interval)
  const cadence = intervalCadence(interval.kind === 'time' ? interval.id : null)
  const layers = ctx.instance.config.layers
  const wanted = useMemo(
    () =>
      layers.flatMap((layer) => {
        const source = layer.hidden ? undefined : pineSource(layer)
        return source === undefined
          ? []
          : [{ layer, source, configKey: JSON.stringify([source, layer.params, intervalKey]) }]
      }),
    [layers, intervalKey],
  )
  const words = { buy: t`买`, sell: t`卖`, exit: t`平仓` }

  useEffect(() => {
    if (!api) return
    const publishAll = () => {
      const bars = api.mainSeries().bars()
      const keep = new Set<string>()
      const markers: ReturnType<typeof strategyMarkers> = []
      const colors = { buy: token('--pnl-up', '#5bd36b'), sell: token('--pnl-down', '#ff5a5a') }
      for (const { layer, source, configKey } of wanted) {
        // 还没算过（声明没交回）或不是策略脚本：不登。
        if (pineKind(source) !== 'strategy') continue
        const key = `${chartId}:${layer.id}`
        keep.add(key)
        const title = pineTitle(source) ?? 'Pine'
        const base = {
          key,
          configKey,
          origin: 'pine' as const,
          cadence,
          chartId,
          layerId: layer.id,
          symbol,
          symbolName,
          title,
          times: bars.map((bar) => bar.time),
          prices: { firstOpen: bars[0]?.open ?? 0, closes: bars.map((bar) => bar.close) },
          // Pine 引擎是外部的 WASM，撮合在引擎里，A 股的涨跌停、T+1、整手与费用管不到；报告里写明（#2170）。
          constraints: { kind: 'off' as const, reason: 'engine' as const },
        }
        const error = pineError(source)
        if (error !== null) {
          publishStrategyRun({ ...base, initialCapital: 0, signals: [], status: { kind: 'error', message: error } })
          continue
        }
        const strategy = pineStrategyResult(source, resolveInputs(pineStudy(source), layer.params), bars)
        // 这一轮还没算完：旧报告与旧标记不动（算完会通知）。
        if (!strategy) continue
        const { result, signals } = toBacktest(strategy)
        publishStrategyRun({
          ...base,
          initialCapital: strategy.initial_capital,
          signals,
          status: { kind: 'done', result },
        })
        markers.push(...strategyMarkers(layer.id, { title, strategy: { signals } }, result, colors, words))
      }
      pruneStrategyRuns(chartId, 'pine', keep)
      setStrategyMarkers(api, 'pine', markers)
    }
    const stop = subscribeScripts(
      wanted.map(({ source }) => source),
      publishAll,
    )
    publishAll()
    return () => {
      stop()
      setStrategyMarkers(api, 'pine', [])
    }
    // words 随语言变，换语言时重画标记即可，不必每次渲染都重订阅。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [api, wanted, chartId, symbol, symbolName, cadence])

  // 图关了：摘掉这张图的结果。
  useEffect(() => () => pruneStrategyRuns(chartId, 'pine', new Set()), [chartId])
  return null
}
