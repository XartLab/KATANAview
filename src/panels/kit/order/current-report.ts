// SPDX-License-Identifier: AGPL-3.0-only
import { currentInterval, intervalKey } from '../chart-interval'
import type { Layer, PanelInstance, Settings } from '../types'
import { backtestSetup, spanKey, type BacktestCosts, type BacktestSpan } from './backtest-setup'
import type { StrategyRun } from './strategy-runs'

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
  return JSON.stringify([script, params, costs?.commission, costs?.slippage, funding])
}

/** 图表设置里存回测区间的键，图表取行情和面板读设置都用它。 */
export const chartSlot = (symbol: string, settings: Settings) => spanKey(symbol, intervalKey(currentInterval(settings)))

/** 报告跑的是不是设置里现在这段。从逐笔建的柱（chart）取不到历史，头一根是图上有的那根，只比右端。 */
export const coversSpan = (span: NonNullable<StrategyRun['span']>, wanted: BacktestSpan) =>
  span.to === wanted.to && (span.chart || span.from === wanted.from)

type Chart = Pick<PanelInstance, 'id' | 'symbol'> & { config: Pick<PanelInstance['config'], 'layers' | 'settings'> }

/** current 就是图上现在这份；updating 在重算；failed 行情没取到或没跑成，没有报告可用。 */
export function reportState(run: StrategyRun, chart: Chart): 'current' | 'updating' | 'failed' {
  const { kind } = run.status
  if (run.updating || kind === 'running') return 'updating'
  const { settings, layers } = chart.config
  const layer = layers.find((item) => item.id === run.layerId)
  if (layer && chart.symbol !== null && run.chartId === chart.id && run.symbol === chart.symbol) {
    const slot = chartSlot(chart.symbol, settings)
    const { spans, costs } = backtestSetup(settings)
    const wanted = spans[slot]
    if (
      run.span?.slot === slot &&
      // 布局只读时区间存不下来，图表按自己定的那段跑。
      (!wanted || coversSpan(run.span, wanted)) &&
      run.asked === askedFor(layer, costs[chart.symbol], run.origin)
    )
      return 'current'
  }
  return kind === 'done' ? 'updating' : 'failed'
}
