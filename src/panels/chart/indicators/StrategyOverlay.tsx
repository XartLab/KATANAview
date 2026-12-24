// SPDX-License-Identifier: AGPL-3.0-only
import { resolveInputs, type ChartApi, type SeriesMarker } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useMemo } from 'react'
import { inputValues, scriptStudy, subscribeScripts } from '../../../analysis/script/study'
import { research } from '../../../connections/sources/research'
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
import { effectiveAdjust } from '../appearance/adjust-mode'
import { exampleReportName } from './ExampleScripts'
import type { PanelContext } from '../../kit/types'
import { token } from '../appearance/css-token'
import type { PriceGrid } from '../shared'
import { tickSizeOf } from '@katanaview/market/rules'
import {
  intervalCadence,
  runFingerprint,
  setStrategyMarkers,
  strategyLayers,
  strategyMarkers,
  tickText,
} from './strategy-overlay'
import { currentInterval } from '../timeframe/timeframes'

// 图上的脚本策略（M3，#1993；决策记录 2026-11-15「脚本策略接口」）：声明里写了 strategy 的脚本图层，拿图上同一段 K 线交给本机服务跑
// （服务里同一份运行时出意图、回放撮合成交），交易画成序列标记（买在低点下方的上箭头、卖在高点上方的下箭头，照 TradingView 策略的成交标记），
// 结果登进 kit/strategy-runs，「回测」面板出报告。后续是否重跑由 runFingerprint 判定。

/** 脚本结果一来就会连着来几次（每个脚本各算完一次）：等这么久没有新的再发请求（起步值，待定：只为合并同一批通知，跟行情频率无关）。 */
const SETTLE_MS = 300

const exampleTitle = (script: string | undefined) => {
  const example = EXAMPLE_SCRIPTS.find((item) => item.script === script)
  return example ? exampleReportName(example.id) : undefined
}

export function StrategyOverlay({
  api,
  ctx,
  symbol,
  grid,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  grid: PriceGrid | null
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
  // 回测用的就是图上这一段 K 线（getBars 已按图上的复权方式取），所以口径天然一致；复权开关一变就要重跑（#3039：原来指纹只看根数与头尾时刻，
  // 切复权后头尾时刻不变，报告还是旧价算的）。
  const adjust = resolved.state === 'ready' ? effectiveAdjust(ctx.settings, resolved.source, layers) : 'none'
  const instrumentId = resolved.state === 'ready' ? resolved.instrument.symbol : ''
  const interval = currentInterval(ctx.settings)
  const timeFrame = interval.kind === 'time' ? interval.id : null
  const cadence = intervalCadence(timeFrame)

  const words = { buy: t`买`, sell: t`卖`, exit: t`平仓` }
  /** 跑一遍；有一份因为没连上本机服务或网络断了没跑成时返回 false，调用方下次不按指纹跳过（脚本错误、服务回错照旧等 K 线变了再跑，免得按行情频率反复发）。first：头一回跑，才先报「正在回测」（之后旧报告留着，跑完直接换，不闪）。 */
  const run = useEffectEvent(async (chart: ChartApi, signal: AbortSignal, first: boolean): Promise<boolean> => {
    let ok = true
    const bars = chart.mainSeries().bars()
    const times = bars.map((bar) => bar.time)
    const markers: SeriesMarker[] = []
    const colors = { buy: token('--pnl-up', '#5bd36b'), sell: token('--pnl-down', '#ff5a5a') }
    const instrument = resolved.state === 'ready' ? resolved.instrument : null
    // 图上的价是复权价时涨跌停价按复权价算会偏，报告里写明（adjusted）；数据源不支持复权、柱从逐笔建时 effectiveAdjust 是 none。
    const { request: ashare, constraints } = ashareRun(instrument, times, ashareOn, adjust !== 'none')
    const basis = { adjust, source: resolved.state === 'ready' ? resolved.source.id : null }
    const wantsExits = exits.stopLossPercent !== null || exits.takeProfitPercent !== null || exits.maxHoldDays !== null
    // 沪深 300 日线基准只给 A 股品种；数据源 id 去掉 service: 前缀（服务里的 id）。
    const benchmarkSource =
      resolved.state === 'ready' && instrument && ASHARE_VENUES.includes(instrument.venue)
        ? resolved.source.id.replace(SERVICE_PREFIX, '')
        : null
    const prices = { firstOpen: bars[0]?.open ?? 0, closes: bars.map((bar) => bar.close) }
    await Promise.all(
      wanted.map(async ({ layer, definition }) => {
        const base: Omit<StrategyRun, 'status'> = {
          key: `${chartId}:${layer.id}`,
          configKey: JSON.stringify([layer.script, layer.params, interval, basis, ashareOn, optionsKey]),
          origin: 'script',
          chartId,
          layerId: layer.id,
          symbol,
          symbolName,
          title: definition.title,
          // 内置示例（脚本没被改过）用指标库里的中文名；用户改过的脚本用它声明的标题。
          titleMessage: exampleTitle(layer.script),
          initialCapital: definition.strategy.initial_capital,
          signals: definition.strategy.signals,
          times,
          prices,
          constraints,
          basis,
          exits,
          slippage: { ticks: slippageTicks ?? definition.strategy.slippage_ticks, tick },
          ...(benchmarkSource ? { benchmarkSymbol: CSI300 } : {}),
          cadence,
        }
        if (first) publishStrategyRun({ ...base, status: { kind: 'running' } })
        const def = scriptStudy(layer.script!)
        const inputs = def ? [...inputValues(definition, resolveInputs(def, layer.params))] : []
        const reply = await research.backtest(
          {
            source: definition.source,
            slots: definition.outputs.length,
            inputs,
            bars,
            strategy: {
              ...definition.strategy,
              slippage_ticks: slippageTicks ?? definition.strategy.slippage_ticks,
            },
            tickSize: tick,
            qtyStep: '0',
            ...(ashare ? { ashare } : {}),
            ...(wantsExits ? { exits } : {}),
            ...(benchmarkSource ? { benchmark: { source: benchmarkSource, symbol: CSI300, interval: timeFrame } } : {}),
          },
          signal,
        )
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

  useEffect(() => {
    pruneStrategyRuns(chartId, 'script', new Set(wanted.map(({ layer }) => `${chartId}:${layer.id}`)))
    if (!api) return
    if (wanted.length === 0) {
      setStrategyMarkers(api, 'script', [])
      return
    }
    let last: string | null = null
    let first = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let controller: AbortController | null = null
    const schedule = () => {
      // 首次已有行情就发起回测。合并同轮通知，连续报价也不能把首轮不断往后推。
      if (timer !== null) {
        if (first) return
        clearTimeout(timer)
      }
      timer = setTimeout(
        () => {
          timer = null
          const bars = api.mainSeries().bars()
          const print = runFingerprint(bars, adjust)
          if (print === last || bars.length === 0) return
          last = print
          controller?.abort()
          const current = new AbortController()
          controller = current
          void run(api, current.signal, first).then((ok) => {
            // 没连上本机服务或网络断了：下次脚本结果或链路一变就重跑，不等下一根收盘。
            if (!ok && !current.signal.aborted) last = null
          })
          first = false
        },
        first ? 0 : SETTLE_MS,
      )
    }
    schedule()
    // 返回工作区时脚本可能命中缓存，不再通知。图表首批 K 线就绪也能唤醒首轮。
    const stopRange = api.subscribeVisibleRange(({ count }) => {
      if (first && count > 0) schedule()
    })
    const stop = subscribeScripts(
      wanted.map(({ layer }) => layer.script!),
      schedule,
    )
    // 本机服务连上、换了地址：之前没跑成的这时重跑（「未连接」的报告自动出来）。
    const stopLink = serviceLink.subscribe(() => {
      if (last === null) schedule()
    })
    return () => {
      stopRange()
      stop()
      stopLink()
      if (timer !== null) clearTimeout(timer)
      controller?.abort()
      setStrategyMarkers(api, 'script', [])
    }
  }, [api, wanted, chartId, tick, ashareOn, instrumentId, timeFrame, optionsKey, adjust])

  // 图关了：摘掉这张图的结果。
  useEffect(() => () => pruneStrategyRuns(chartId, 'script', new Set()), [chartId])
  return null
}
