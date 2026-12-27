// SPDX-License-Identifier: AGPL-3.0-only
import type { ReportRef } from '@katanaview/market/wire/engine-launch'
import { textHash } from '../../../analysis/text-hash'
import { currentInterval, intervalKey } from '../chart-interval'
import type { Layer, PanelInstance, Settings } from '../types'
import { backtestSetup, pineCostKey, spanKey, type BacktestCosts, type BacktestSpan } from './backtest-setup'
import type { BacktestExits } from '../../../connections/sources/research'
import { NO_EXITS, type StrategyRun } from './strategy-runs'

// 手里这份报告是不是图上现在这一份。启动、开始优化、用这组参数都只认这一处：图上改了品种、周期、区间、参数或成本，
// 到重算完之间，登着的还是旧的，拿去用会跟图上对不上。

/** 图层和成本里会改变结果的那几项，写成一个字。图表开跑时记在报告上（asked），看报告时拿现在的再写一遍来比。 */
export function askedFor(
  { script, params }: Pick<Layer, 'script' | 'params'>,
  costs: BacktestCosts | undefined,
  origin: StrategyRun['origin'],
): string {
  // Pine 引擎不算资金费，开关它不重跑。
  const funding = origin === 'script' ? costs?.funding : undefined
  return JSON.stringify([script, params, costs?.commission, costs?.slippage, funding, costs?.capital, costs?.mode])
}

/** 图表设置里存回测区间的键，图表取行情和面板读设置都用它。 */
export const chartSlot = (symbol: string, settings: Settings) => spanKey(symbol, intervalKey(currentInterval(settings)))

/** 报告跑的是不是设置里现在这段。从逐笔建的柱（chart）取不到历史，头一根是图上有的那根，只比右端。 */
export const coversSpan = (span: ReportRef['span'], wanted: BacktestSpan) =>
  span.to === wanted.to && (span.chart || span.from === wanted.from)

type Chart = Pick<PanelInstance, 'id' | 'symbol'> & { config: Pick<PanelInstance['config'], 'layers' | 'settings'> }

/** 报告跑的还是图上这个品种、这一段时，图上这份策略现在的条件（askedFor 的写法）；不是是 null。 */
function askedNow(
  report: { chartId: string; layerId: string; symbol: string; span?: ReportRef['span'] | undefined },
  origin: StrategyRun['origin'],
  chart: Chart,
): string | null {
  const { settings, layers } = chart.config
  const layer = layers.find((item) => item.id === report.layerId)
  if (!layer || chart.symbol === null || report.chartId !== chart.id || report.symbol !== chart.symbol) return null
  const slot = chartSlot(chart.symbol, settings)
  const { spans, costs } = backtestSetup(settings)
  const wanted = spans[slot]
  // 布局只读时区间存不下来，图表按自己定的那段跑。
  if (report.span?.slot !== slot || (wanted && !coversSpan(report.span, wanted))) return null
  return askedFor(layer, costs[origin === 'pine' ? pineCostKey(chart.symbol, report.layerId) : chart.symbol], origin)
}

/** current 就是图上现在这份；updating 在重算；failed 行情没取到或没跑成，没有报告可用。 */
export function reportState(run: StrategyRun, chart: Chart): 'current' | 'updating' | 'failed' {
  const { kind } = run.status
  if (run.updating || kind === 'running') return 'updating'
  const asked = askedNow(run, run.origin, chart)
  if (asked !== null && run.asked === asked) return 'current'
  return kind === 'done' ? 'updating' : 'failed'
}

/** 图表设置以外还会改变撮合结果的：离场规则（回测面板的设置）、K 线从哪个数据源来。 */
export type ReportEnv = { exits: BacktestExits; source: string | null }

/**
 * 撮合用到的条件写成一个指纹：asked 有脚本（本金、信号、脚本自己的手续费都在里面）、参数、手续费、滑点、资金费开关，
 * 品种、周期、区间在 askedNow 里另外比。A 股约束、复权对能启动的永续不起作用，不算。
 */
const fingerprint = (asked: string, { exits, source }: ReportEnv) =>
  textHash(JSON.stringify([asked, exits.stopLossPercent, exits.takeProfitPercent, exits.maxHoldDays, source]))

/** 启动时记下这份报告的样子：条件只记指纹，脚本原文太长。 */
export function reportRef(run: StrategyRun): ReportRef | null {
  const { chartId, layerId, symbol, asked, span, exits = NO_EXITS, basis } = run
  if (asked === undefined || !span) return null
  const { slot, from, to, chart } = span
  return {
    chartId,
    layerId,
    symbol,
    asked: fingerprint(asked, { exits, source: basis?.source ?? null }),
    span: { slot, from, to, chart },
  }
}

/** 这张图现在跑出来的还是不是记下的那份：策略没藏起来、那段区间还存着、条件一样。能启动的只有脚本策略。 */
export function stillReported(ref: ReportRef, chart: Chart, env: ReportEnv): boolean {
  const asked = askedNow(ref, 'script', chart)
  const hidden = chart.config.layers.find((layer) => layer.id === ref.layerId)?.hidden
  const kept = backtestSetup(chart.config.settings).spans[ref.span.slot] !== undefined
  return asked !== null && kept && !hidden && fingerprint(asked, env) === ref.asked
}
