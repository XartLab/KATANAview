// SPDX-License-Identifier: AGPL-3.0-only
import { resolveInputs, type Bar, type ChartApi, type SeriesMarker } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useMemo } from 'react'
import { inputValues, scriptStudy, subscribeScriptOutputs } from '../../../analysis/script/study'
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
import { exampleReportName, exampleSignalNames } from './ExampleScripts'
import type { PanelContext } from '../../kit/types'
import { token } from '../appearance/css-token'
import type { PriceGrid } from '../shared'
import { tickSizeOf } from '@katanaview/market/rules'
import { intervalCadence, setStrategyMarkers, strategyLayers, strategyMarkers, tickText } from './strategy-overlay'
import { currentInterval } from '../timeframe/timeframes'

// 图上的脚本策略（M3，#1993；决策记录 2026-11-15「脚本策略接口」）：声明里写了 strategy 的脚本图层，拿图上同一段 K 线交给本机服务跑
// （服务里同一份运行时出意图、回放撮合成交），交易画成序列标记（买在低点下方的上箭头、卖在高点上方的下箭头，照 TradingView 策略的成交标记），
// 结果登进 kit/strategy-runs，「回测」面板出报告。K 线的指纹（根数、头尾的开盘时刻）变了才重跑：实时那根在跳不重跑，收盘出新根才跑。

/** 脚本结果一来就会连着来几次（每个脚本各算完一次）：等这么久没有新的再发请求（起步值，待定：只为合并同一批通知，跟行情频率无关）。 */
const SETTLE_MS = 300

const fingerprint = (bars: readonly Bar[]) =>
  bars.length === 0 ? '0' : `${bars.length}:${bars[0].time}:${bars[bars.length - 1].time}`

const exampleTitle = (script: string | undefined) => {
  const example = EXAMPLE_SCRIPTS.find((item) => item.script === script)
  return example ? exampleReportName(example.id) : undefined
}

/** 内置示例（脚本没改过）的信号译名；用户改过的脚本是 undefined，报告写脚本里的原名（#3028 评审）。 */
const exampleSignals = (script: string | undefined) => {
  const example = EXAMPLE_SCRIPTS.find((item) => item.script === script)
  return example ? exampleSignalNames(example.id) : undefined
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
  // 回测面板里的「A 股约束」开关（#2170）；品种认出来了、开关变了都要重跑（下面 effect 的依赖）。
  const { ashare: ashareOn } = useStrategyOptions()
  const instrumentId = resolved.state === 'ready' ? resolved.instrument.symbol : ''
  const interval = currentInterval(ctx.settings)
  const timeFrame = interval.kind === 'time' ? interval.id : null
  const cadence = intervalCadence(timeFrame)

  const words = { buy: t`买`, sell: t`卖`, exit: t`平仓` }
  /** 跑一遍；有一份因为没连上本机服务或网络断了没跑成时返回 false，调用方下次不按指纹跳过（脚本错误、服务回错照旧等 K 线变了再跑，免得按行情频率反复发）。first：头一回跑，才先报「正在回测」（之后旧报告留着，跑完直接换，不闪）。 */
  const run = useEffectEvent(async (chart: ChartApi, signal: AbortSignal, first: boolean): Promise<boolean> => {
    // 有没有一份因为没连上、网络断了没跑成（各份并行跑，记在一个对象上，不重新赋值局部变量：React 编译器的 immutability 提示）。
    const outcome = { ok: true }
    const bars = chart.mainSeries().bars()
    const times = bars.map((bar) => bar.time)
    const markers: SeriesMarker[] = []
    const colors = { buy: token('--pnl-up', '#5bd36b'), sell: token('--pnl-down', '#ff5a5a') }
    const instrument = resolved.state === 'ready' ? resolved.instrument : null
    // 图上的价是复权价时涨跌停价按复权价算会偏，报告里写明（adjusted）；数据源不支持复权、柱从逐笔建时 effectiveAdjust 是 none。
    const adjusted = resolved.state === 'ready' && effectiveAdjust(ctx.settings, resolved.source, layers) !== 'none'
    const { request: ashare, constraints } = ashareRun(instrument, times, ashareOn, adjusted)
    // 沪深 300 日线基准只给 A 股品种；数据源 id 去掉 service: 前缀（服务里的 id）。
    const benchmarkSource =
      resolved.state === 'ready' && instrument && ASHARE_VENUES.includes(instrument.venue)
        ? resolved.source.id.replace(SERVICE_PREFIX, '')
        : null
    const prices = { firstOpen: bars[0]?.open ?? 0, closes: bars.map((bar) => bar.close) }
    // 交易 K 线弹层（#2852）画的就是这一段：拷一份，图上实时那根原地改的不影响报告。
    const snapshot = bars.map((bar) => ({ ...bar }))
    const tickSize = Number(tick)
    await Promise.all(
      wanted.map(async ({ layer, definition }) => {
        const base: Omit<StrategyRun, 'status'> = {
          key: `${chartId}:${layer.id}`,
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
          signalMessages: exampleSignals(layer.script),
          times,
          prices,
          bars: snapshot,
          ...(tickSize > 0 ? { tickSize } : {}),
          constraints,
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
            strategy: definition.strategy,
            tickSize: tick,
            qtyStep: '0',
            ...(ashare ? { ashare } : {}),
            ...(benchmarkSource ? { benchmark: { source: benchmarkSource, symbol: CSI300, interval: timeFrame } } : {}),
          },
          signal,
        )
        if (signal.aborted) return
        if (!reply.ok) {
          if (reply.reason === 'absent' || reply.reason === 'network') outcome.ok = false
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
    return outcome.ok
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
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        const bars = api.mainSeries().bars()
        const print = fingerprint(bars)
        // 还没有 K 线：不跑（报告面板写「没有数据」），等数据到了脚本算完再来。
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
      }, SETTLE_MS)
    }
    schedule()
    const stop = subscribeScriptOutputs(schedule)
    // 本机服务连上、换了地址：之前没跑成的这时重跑（「未连接」的报告自动出来）。
    const stopLink = serviceLink.subscribe(() => {
      if (last === null) schedule()
    })
    return () => {
      stop()
      stopLink()
      if (timer) clearTimeout(timer)
      controller?.abort()
      setStrategyMarkers(api, 'script', [])
    }
  }, [api, wanted, chartId, tick, ashareOn, instrumentId, timeFrame])

  // 图关了：摘掉这张图的结果。
  useEffect(() => () => pruneStrategyRuns(chartId, 'script', new Set()), [chartId])
  return null
}
