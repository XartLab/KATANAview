// SPDX-License-Identifier: AGPL-3.0-only
import { resolveInputs, type Bar, type ChartApi, type SeriesMarker } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useMemo } from 'react'
import { inputValues, scriptStudy } from '../../../analysis/script/study'
import { research, type BacktestRequest } from '../../../connections/sources/research'
import { SERVICE_PREFIX, serviceLink } from '../../../connections/sources/service-sources'
import { EXAMPLE_SCRIPTS } from '../../../analysis/script/examples'
import { ASHARE_VENUES, CSI300, ashareRun } from '../../kit/market/ashare-constraints'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import {
  publishStrategyRun,
  pruneStrategyRuns,
  useStrategyOptions,
  type StrategyRun,
} from '../../kit/order/strategy-runs'
import { exampleReportName } from './ExampleScripts'
import type { PanelContext } from '../../kit/types'
import { token } from '../appearance/css-token'
import type { PriceGrid } from '../shared'
import { tickSizeOf } from '@katanaview/market/rules'
import {
  intervalCadence,
  publishWaiting,
  setStrategyMarkers,
  strategyLayers,
  strategyMarkers,
  tickText,
} from './strategy-overlay'
import { currentInterval } from '../timeframe/timeframes'
import type { BacktestBars, BacktestFeed } from './use-backtest-bars'

// 图上的脚本策略（M3，#1993；决策记录 2026-11-15「脚本策略接口」）：声明里写了 strategy 的脚本图层，拿固定区间的 K 线（use-backtest-bars）
// 交给本机服务跑（服务里同一份运行时出意图、回放撮合成交），交易画成序列标记（买在低点下方的上箭头、卖在高点上方的下箭头，照 TradingView
// 策略的成交标记），结果登进 kit/strategy-runs，「回测」面板出报告。区间、脚本、参数和成交设置变了才重跑。

const exampleTitle = (script: string | undefined) => {
  const example = EXAMPLE_SCRIPTS.find((item) => item.script === script)
  return example ? exampleReportName(example.id) : undefined
}

export function StrategyOverlay({
  api,
  ctx,
  symbol,
  grid,
  feed,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  grid: PriceGrid | null
  feed: BacktestFeed
}) {
  const { t } = useLingui()
  const chartId = ctx.instance.id
  const layers = ctx.instance.config.layers
  const wanted = useMemo(() => strategyLayers(layers), [layers])
  const tick = tickText(grid ? tickSizeOf(grid) : 0)
  const resolved = useResolvedSymbol(symbol, chartId)
  const symbolName = resolved.state === 'ready' ? resolved.instrument.name : undefined
  // 回测面板里的「A 股约束」开关（#2170）与离场规则、滑点（#3039）；品种认出来了、选项变了都要重跑（下面 effect 的依赖）。
  const { ashare: ashareOn, exits, slippageTicks } = useStrategyOptions()
  const optionsKey = `${exits.stopLossPercent}|${exits.takeProfitPercent}|${exits.maxHoldDays}|${slippageTicks}`
  const adjust = feed.data?.adjust ?? 'none'
  const instrumentId = resolved.state === 'ready' ? resolved.instrument.symbol : ''
  const interval = currentInterval(ctx.settings)
  const timeFrame = interval.kind === 'time' ? interval.id : null
  const cadence = intervalCadence(timeFrame)

  const words = { buy: t`买`, sell: t`卖`, exit: t`平仓` }
  /** 跑一遍；有一份因为没连上本机服务或网络断了没跑成时返回 false，链路一变再试（脚本错误、服务回错不重试，重试也是同样的错）。 */
  const run = useEffectEvent(async (chart: ChartApi, data: BacktestBars, signal: AbortSignal): Promise<boolean> => {
    let ok = true
    const bars = data.bars as Bar[]
    const times = bars.map((bar) => bar.time)
    const prices = { firstOpen: bars[0]!.open, closes: bars.map((bar) => bar.close) }
    const markers: SeriesMarker[] = []
    const colors = { buy: token('--pnl-up', '#5bd36b'), sell: token('--pnl-down', '#ff5a5a') }
    const instrument = resolved.state === 'ready' ? resolved.instrument : null
    // 图上的价是复权价时涨跌停价按复权价算会偏，报告里写明（adjusted）；数据源不支持复权、柱从逐笔建时 effectiveAdjust 是 none。
    const { request: ashare, constraints } = ashareRun(instrument, times, ashareOn, adjust !== 'none')
    const basis = { adjust, source: data.source }
    const wantsExits = exits.stopLossPercent !== null || exits.takeProfitPercent !== null || exits.maxHoldDays !== null
    // 沪深 300 日线基准只给 A 股品种；数据源 id 去掉 service: 前缀（服务里的 id）。
    const benchmarkSource =
      data.source && instrument && ASHARE_VENUES.includes(instrument.venue)
        ? data.source.replace(SERVICE_PREFIX, '')
        : null
    await Promise.all(
      wanted.map(async ({ layer, definition }) => {
        const def = scriptStudy(layer.script!)
        const request: BacktestRequest = {
          source: definition.source,
          slots: definition.outputs.length,
          inputs: def ? [...inputValues(definition, resolveInputs(def, layer.params))] : [],
          bars,
          strategy: {
            ...definition.strategy,
            commission_percent: definition.strategy.commission_percent ?? 0,
            slippage_ticks: slippageTicks ?? definition.strategy.slippage_ticks,
          },
          tickSize: tick,
          qtyStep: '0',
          ...(ashare ? { ashare } : {}),
          ...(wantsExits ? { exits } : {}),
          ...(benchmarkSource ? { benchmark: { source: benchmarkSource, symbol: CSI300, interval: timeFrame } } : {}),
        }
        const base: Omit<StrategyRun, 'status'> = {
          key: `${chartId}:${layer.id}`,
          configKey: JSON.stringify([layer.script, layer.params, data.key, ashareOn, optionsKey]),
          origin: 'script',
          chartId,
          layerId: layer.id,
          symbol,
          symbolName,
          title: definition.title,
          // 内置示例（脚本没被改过）用指标库里的中文名；用户改过的脚本用它声明的标题。
          titleMessage: exampleTitle(layer.script),
          initialCapital: definition.strategy.initial_capital,
          commissionUnset: definition.strategy.commission_percent === null,
          signals: definition.strategy.signals,
          times,
          prices,
          constraints,
          basis,
          span: data.span,
          exits,
          slippage: { ticks: slippageTicks ?? definition.strategy.slippage_ticks, tick },
          ...(benchmarkSource ? { benchmarkSymbol: CSI300 } : {}),
          cadence,
          request,
        }
        publishStrategyRun({ ...base, status: { kind: 'running' } })
        const reply = await research.backtest(request, signal)
        if (signal.aborted) return
        if (!reply.ok) {
          if (reply.reason === 'absent' || reply.reason === 'network') ok = false
          publishStrategyRun({
            ...base,
            status: reply.reason === 'absent' ? { kind: 'absent' } : { kind: 'error', message: reply.message },
          })
          return
        }
        publishStrategyRun({ ...base, status: { kind: 'done', result: reply.value } })
        markers.push(...strategyMarkers(layer.id, definition, reply.value, colors, words))
      }),
    )
    if (!signal.aborted) setStrategyMarkers(chart, 'script', markers)
    return ok
  })

  const { data, error } = feed
  useEffect(() => {
    pruneStrategyRuns(chartId, 'script', new Set(wanted.map(({ layer }) => `${chartId}:${layer.id}`)))
    if (!api) return
    if (wanted.length === 0) {
      setStrategyMarkers(api, 'script', [])
      return
    }
    if (!data) {
      publishWaiting(
        wanted.map(({ layer, definition }) => ({
          key: `${chartId}:${layer.id}`,
          origin: 'script',
          chartId,
          layerId: layer.id,
          symbol,
          symbolName,
          title: definition.title,
          titleMessage: exampleTitle(layer.script),
        })),
        feed.slot,
        error,
      )
      return
    }
    let controller = new AbortController()
    let missed = false
    const go = () => {
      controller.abort()
      controller = new AbortController()
      const { signal } = controller
      missed = false
      void run(api, data, signal).then((ok) => {
        missed = !ok && !signal.aborted
      })
    }
    go()
    // 本机服务连上、换了地址：之前没跑成的这时重跑（「未连接」的报告自动出来）。
    const stopLink = serviceLink.subscribe(() => {
      if (missed) go()
    })
    return () => {
      stopLink()
      controller.abort()
      setStrategyMarkers(api, 'script', [])
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 品种名、脚本标题只在登「正在取」时用，变了不用重跑
  }, [api, wanted, chartId, tick, ashareOn, instrumentId, optionsKey, data, error])

  // 图关了：摘掉这张图的结果。
  useEffect(() => () => pruneStrategyRuns(chartId, 'script', new Set()), [chartId])
  return null
}
