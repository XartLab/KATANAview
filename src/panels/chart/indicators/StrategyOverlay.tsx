// SPDX-License-Identifier: AGPL-3.0-only
import { resolveInputs, type Bar, type ChartApi, type SeriesMarker } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useMemo } from 'react'
import { parseScript } from '../../../analysis/script/definition'
import { inputValues, scriptStudy } from '../../../analysis/script/study'
import { research, type BacktestRequest } from '../../../connections/sources/research'
import { SERVICE_PREFIX, serviceLink } from '../../../connections/sources/service-sources'
import { EXAMPLE_SCRIPTS } from '../../../analysis/script/examples'
import { ASHARE_VENUES, CSI300, ashareRun } from '../../kit/market/ashare-constraints'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { resolveCosts } from '../../kit/order/backtest-costs'
import type { BacktestCosts } from '../../kit/order/backtest-setup'
import { askedFor } from '../../kit/order/current-report'
import {
  calendarOf,
  publishStrategyRun,
  pruneStrategyRuns,
  startStrategyRun,
  useStrategyOptions,
  type StrategyRun,
} from '../../kit/order/strategy-runs'
import { exampleReportName } from '../../../analysis/script/strategy-labels'
import type { LayerVersion, PanelContext } from '../../kit/types'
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
import { chartFrame } from '../../kit/chart-interval'
import type { BacktestBars, BacktestFeed } from './use-backtest-bars'
import type { BacktestFunding } from './use-backtest-funding'

// 图上的脚本策略（M3，#1993；决策记录 2026-11-15「脚本策略接口」）：声明里写了 strategy 的脚本图层，拿固定区间的 K 线（use-backtest-bars）
// 交给本机服务跑（服务里同一份运行时出意图、回放撮合成交），交易画成序列标记（买在低点下方的上箭头、卖在高点上方的下箭头，照 TradingView
// 策略的成交标记），结果登进 kit/strategy-runs，「回测」面板出报告。区间、脚本、参数和成交设置变了才重跑。

const exampleTitle = (script: string | undefined) => {
  const example = EXAMPLE_SCRIPTS.find((item) => item.script === script)
  return example ? exampleReportName(example.id) : undefined
}

/** 改之前的脚本和参数，用现在这份请求重跑：行情、成本、离场规则都一样，差别只来自改动。 */
async function runBefore({ script = '', params }: LayerVersion, run: StrategyRun, signal: AbortSignal) {
  const check = parseScript(script)
  const def = scriptStudy(script)
  if (!check.ok || !check.definition.strategy || !def || !run.request) return
  const { definition } = check
  const { strategy } = run.request
  const reply = await research.backtest(
    {
      ...run.request,
      source: definition.source,
      slots: definition.outputs.length,
      inputs: [...inputValues(definition, resolveInputs(def, params))],
      strategy: {
        ...check.definition.strategy,
        commission_percent: strategy.commission_percent,
        slippage_ticks: strategy.slippage_ticks,
      },
    },
    signal,
  )
  if (signal.aborted) return
  publishStrategyRun({
    ...run,
    before: {
      initialCapital: check.definition.strategy.initial_capital,
      status: reply.ok ? { kind: 'done', result: reply.value } : { kind: 'error', message: reply.message },
    },
  })
}

export function StrategyOverlay({
  api,
  ctx,
  symbol,
  grid,
  feed,
  costs: saved,
  funding,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  grid: PriceGrid | null
  feed: BacktestFeed
  /** 用户给这个品种改过的成本。 */
  costs: BacktestCosts | undefined
  funding: BacktestFunding
}) {
  const { t } = useLingui()
  const chartId = ctx.instance.id
  const layers = ctx.instance.config.layers
  const wanted = useMemo(() => strategyLayers(layers), [layers])
  const tick = tickText(grid ? tickSizeOf(grid) : 0)
  const resolved = useResolvedSymbol(symbol, chartId)
  const symbolName = resolved.state === 'ready' ? resolved.instrument.name : undefined
  // 回测面板里的「A 股约束」开关（#2170）与离场规则（#3039）；品种认出来了、选项变了都要重跑（下面 effect 的依赖）。
  const { ashare: ashareOn, exits } = useStrategyOptions()
  const optionsKey = `${exits.stopLossPercent}|${exits.takeProfitPercent}|${exits.maxHoldDays}`
  const costsKey = JSON.stringify([saved, typeof funding === 'string' ? funding : funding.length])
  const adjust = feed.data?.adjust ?? 'none'
  const instrumentId = resolved.state === 'ready' ? resolved.instrument.symbol : ''
  const timeFrame = chartFrame(ctx.settings)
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
        const { commission_percent: fee, slippage_ticks: slip } = definition.strategy
        // 解析时滑点没写的已经补成 0，这里当没写：报告说「没算」，不说「脚本写了 0」。
        const costs = resolveCosts(symbol, { commission: fee, slippage: slip > 0 ? slip : null }, saved)
        const request: BacktestRequest = {
          source: definition.source,
          slots: definition.outputs.length,
          inputs: def ? [...inputValues(definition, resolveInputs(def, layer.params))] : [],
          bars,
          strategy: {
            ...definition.strategy,
            // A 股的费率是交易所规则定的，走 ashare。
            commission_percent: ashare ? 0 : (costs.commission ?? 0),
            slippage_ticks: costs.slippage ?? 0,
          },
          tickSize: tick,
          qtyStep: '0',
          // 引擎按仓位差下单：同向调仓只按差额收费，图上的成交、报告和参数优化同一口径（决策记录 0065）。A 股有 T+1，照实一平一开。
          ...(ashare ? { ashare } : { netRebalance: true }),
          ...(typeof funding === 'string' ? {} : { funding }),
          ...(wantsExits ? { exits } : {}),
          ...(benchmarkSource ? { benchmark: { source: benchmarkSource, symbol: CSI300, interval: timeFrame } } : {}),
        }
        const settingsKey = JSON.stringify([layer.script, layer.params, data.key, ashareOn, optionsKey])
        const base: Omit<StrategyRun, 'status'> = {
          key: `${chartId}:${layer.id}`,
          settingsKey,
          configKey: JSON.stringify([settingsKey, costsKey]),
          asked: askedFor(layer, saved, 'script'),
          costs: { ...costs, funding: typeof funding === 'string' ? (funding as 'none' | 'off' | 'failed') : 'wanted' },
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
          span: data.span,
          exits,
          slippage: { ticks: costs.slippage ?? 0, tick },
          ...(benchmarkSource ? { benchmarkSymbol: CSI300 } : {}),
          calendar: calendarOf(instrument),
          cadence,
          request,
        }
        startStrategyRun(base)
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
        const done: StrategyRun = { ...base, status: { kind: 'done', result: reply.value } }
        publishStrategyRun(done)
        markers.push(...strategyMarkers(layer.id, definition, reply.value, colors, words))
        if (layer.before) void runBefore(layer.before, done, signal)
      }),
    )
    if (!signal.aborted) setStrategyMarkers(chart, 'script', markers)
    return ok
  })

  const { error } = feed
  // 资金费历史到了才跑：先跑一遍不算的，数会跳一下。
  const data = funding === 'loading' ? null : feed.data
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
  }, [api, wanted, chartId, tick, ashareOn, instrumentId, optionsKey, costsKey, data, error])

  // 图关了：摘掉这张图的结果。
  useEffect(() => () => pruneStrategyRuns(chartId, 'script', new Set()), [chartId])
  return null
}
