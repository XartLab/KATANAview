// SPDX-License-Identifier: AGPL-3.0-only
import { spanOf } from '../../kit/prospect/prospect-model'
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useMemo } from 'react'
import { declaresStrategy, guessTitle } from '../../../analysis/pine/declaration'
import { toBacktest } from '../../../analysis/pine/strategy'
import { backtestPine } from '../../../analysis/pine/study'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { pineCosts, pineFixedFee } from '../../../analysis/pine/costs'
import { isPerpetual, resolveCosts } from '../../kit/order/backtest-costs'
import { backtestSetup, pineCostKey } from '../../kit/order/backtest-setup'
import { askedFor } from '../../kit/order/current-report'
import {
  calendarOf,
  publishStrategyRun,
  pruneStrategyRuns,
  startStrategyRun,
  type StrategyRun,
} from '../../kit/order/strategy-runs'
import type { PanelContext } from '../../kit/types'
import { chartFrame } from '../../kit/chart-interval'
import { intervalCadence, pineStrategyLayers, publishWaiting, tickText } from './strategy-overlay'
import { usePineMarket } from '../../kit/use-pine-market'
import type { BacktestFeed } from './use-backtest-bars'

// 图上的 Pine 策略（#2151 第 2 步）：声明里写了 strategy() 的 Pine 图层，拿固定区间的 K 线（use-backtest-bars）在 Worker 里的引擎回测
// （不下单、不碰任何账户）。跟图上画的指标分开跑：那份跟着图上加载的 K 线变。
// 结果译成策略报告的形状登进 kit/strategy-runs，「回测」面板出报告，成交画成序列标记（同本机服务那一路的画法）。

export function PineStrategyOverlay({
  api,
  ctx,
  symbol,
  tick,
  feed,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  /** 最小价位；不知道是 0。 */
  tick: number
  feed: BacktestFeed
}) {
  const chartId = ctx.instance.id
  const market = usePineMarket(chartId, symbol, true)
  const resolved = useResolvedSymbol(symbol, chartId)
  const symbolName = resolved.state === 'ready' ? resolved.instrument.name : undefined
  const calendar = calendarOf(resolved.state === 'ready' ? resolved.instrument : null)
  const interval = chartFrame(ctx.settings)
  const cadence = intervalCadence(interval)
  const layers = ctx.instance.config.layers
  const wanted = useMemo(() => pineStrategyLayers(layers, true), [layers])
  const { data, error } = feed
  const edits = backtestSetup(ctx.settings).costs
  const costsKey = JSON.stringify(wanted.map(({ layer }) => edits[pineCostKey(symbol, layer.id)]))

  useEffect(() => {
    pruneStrategyRuns(chartId, 'pine', new Set(wanted.map(({ layer }) => `${chartId}:${layer.id}`)))
    if (!api || wanted.length === 0) return
    const identity = ({ layer, source }: (typeof wanted)[number]) => ({
      key: `${chartId}:${layer.id}`,
      origin: 'pine' as const,
      chartId,
      layerId: layer.id,
      symbol,
      symbolName,
      title: guessTitle(source) ?? 'Pine',
    })
    if (!data) {
      publishWaiting(wanted.map(identity), feed.slot, error)
      return
    }
    let stopped = false
    const { bars } = data
    void Promise.all(
      wanted.map(async (item) => {
        const saved = edits[pineCostKey(symbol, item.layer.id)]
        const settingsKey = JSON.stringify([item.source, item.layer.params, data.key])
        const costs = resolveCosts(symbol, pineCosts(item.source), saved)
        const fixed =
          saved?.commission === undefined
            ? pineFixedFee(item.source)
            : saved.mode
              ? { mode: saved.mode, amount: saved.commission }
              : null
        // 脚本写了的照脚本；没写的（公开费率）和用户改的换进去，不悄悄按零算。
        const change = {
          capital: saved?.capital,
          mode: saved?.mode,
          ...(costs.commission === null || costs.commissionFrom === 'script' ? {} : { commission: costs.commission }),
          ...(costs.slippage === null || costs.slippageFrom === 'script' ? {} : { slippage: costs.slippage }),
        }
        const base: Omit<StrategyRun, 'status'> = {
          ...identity(item),
          settingsKey,
          configKey: JSON.stringify([settingsKey, saved]),
          asked: askedFor(item.layer, saved, 'pine'),
          costs: {
            ...costs,
            ...(fixed ? { commission: null, fixed } : {}),
            funding: isPerpetual(symbol) ? 'engine' : 'none',
          },
          ...(costs.slippage === null ? {} : { slippage: { ticks: costs.slippage, tick: tickText(tick) } }),
          calendar,
          cadence,
          initialCapital: 0,
          signals: [],
          times: bars.map((bar) => bar.time),
          prices: { firstOpen: bars[0]!.open, closes: bars.map((bar) => bar.close) },
          pineMarket: { bars, tickSize: tick },
          pineRun: { params: item.layer.params, costs: change, market },
          // Pine 引擎是外部的 WASM，撮合在引擎里，A 股的涨跌停、T+1、整手与费用管不到；报告里写明（#2170）。
          constraints: { kind: 'off', reason: 'engine' },
          basis: { adjust: data.adjust, source: data.source },
          span: data.span,
        }
        startStrategyRun(base)
        const started = performance.now()
        const reply = await backtestPine(item.source, item.layer.params, bars, tick, change, market)
        if (stopped) return
        if (!reply.ok) {
          publishStrategyRun({ ...base, status: { kind: 'error', message: reply.error } })
          return
        }
        const { title, strategy } = reply
        const { result, signals } = toBacktest(strategy)
        const done: StrategyRun = {
          ...base,
          elapsedMs: performance.now() - started,
          ...(interval && bars[0]
            ? {
                paperStrategy: {
                  ...reply.script,
                  interval,
                  from: bars[0].time,
                  name: title,
                  instrument: symbol,
                  feed: data.source,
                  adjust: data.adjust,
                },
              }
            : {}),
          pineScript: { ...reply.script, schema: reply.schema },
          title,
          initialCapital: strategy.initial_capital,
          ...(typeof strategy.risk_free_rate === 'number' ? { riskFreeRate: strategy.risk_free_rate } : {}),
          signals,
          tested: spanOf(
            bars.map((bar) => bar.time),
            reply.script.intervalMs,
          ),
          status: { kind: 'done', result },
        }
        publishStrategyRun(done)
        const { before } = item.layer
        // 改之前的那份按现在的成本跑，差别只来自改动。脚本里用变量写的成本读不出数，照它自己的。
        if (before?.script && declaresStrategy(before.script))
          void backtestPine(
            before.script,
            before.params,
            bars,
            tick,
            {
              capital: saved?.capital,
              mode: saved?.mode,
              ...(costs.commission === null ? {} : { commission: costs.commission }),
              ...(costs.slippage === null ? {} : { slippage: costs.slippage }),
            },
            market,
          ).then((earlier) => {
            if (stopped) return
            publishStrategyRun({
              ...done,
              before: earlier.ok
                ? {
                    initialCapital: earlier.strategy.initial_capital,
                    status: { kind: 'done', result: toBacktest(earlier.strategy).result },
                  }
                : { initialCapital: 0, status: { kind: 'error', message: earlier.error } },
            })
          })
      }),
    )
    return () => {
      stopped = true
    }
    // 品种名只用来显示，不必重跑。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [api, wanted, chartId, symbol, calendar, cadence, interval, tick, costsKey, data, error, market])

  // 图关了：摘掉这张图的结果。
  useEffect(() => () => pruneStrategyRuns(chartId, 'pine', new Set()), [chartId])
  return null
}
