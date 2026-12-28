// SPDX-License-Identifier: AGPL-3.0-only
import { MIN_SAMPLE_TRADES, reportStats } from '@katanaview/market/backtest-stats'
import type { BacktestResult } from '../../connections/sources/research'
import { leverageOf, type Leverage } from './leverage-model'
import { barMs } from '../kit/order/backtest-setup'
import type { StrategyRun } from '../kit/order/strategy-runs'

// 换一段再验：参数固定不动，在没参与挑选的另一段历史上按同一套成本再跑一次，跟挑参数那段并排比。
// 照成熟产品的做法（只取做法，不抄代码）：
//  P1. 前后两段分数和参数放在一起看，时间上分开：MetaTrader 5 Strategy Tester 的 Forward
//      https://www.metatrader5.com/en/terminal/help/algotrading/strategy_optimization#forward（引自先前调研）
//  P2. 逐项写另一段还剩多少，由赚变亏直接算没通过：StrategyQuant 的 IS and OOS Degradation Score
//      https://strategyquant.com/codebase/is-and-oos-degradation-score/
//  P3. 两段长短不同时按时间摊平再比：MultiCharts 的 walk-forward 效率
//      https://www.multicharts.com/trading-software/index.php?title=Strategy_Robustness（页面 403，只看到搜索摘要）
//  P4. 留出来的那段研究时碰不到：QuantConnect 的 Out of Sample Period；这里反过来，跟挑选用过的重叠就不给跑
//      https://www.quantconnect.com/docs/v2/cloud-platform/backtesting/results

const DAY = 86_400_000

/** 含两端。要去取的一段按 K 线开盘时刻写；用过的一段是真实时刻，到最后一根收盘前一毫秒（spanOf）。 */
export type Span = { from: number; to: number }
/** 挑参数用过的几段；checked 是拿哪一组验过哪一段。 */
export type UsedSpans = { spans: readonly Span[]; checked: readonly (Span & { combo: string })[] }

export type Figures = Span & {
  bars: number
  days: number
  profit: number
  returnRate: number
  /** ≤ 0。 */
  drawdown: number
  drawdownRate: number
  trades: number
  /** 每笔平均净盈亏；一笔没平是 null。 */
  avgTrade: number | null
  /** 收益率按天数平摊（不计复利），两段长短不同也能比。 */
  daily: number
  leverage: Leverage | null
  /** 哪根亏光的。 */
  ruinedAt: number | null
  /** 跳空亏过头，多亏的没记到账户。 */
  overdrawn?: boolean
}
export type CurvePoint = { time: number; value: number }
export type Segment = { figures: Figures; curve: CurvePoint[] }

export type Proof = {
  /** 第几组参数。 */
  at: number
  span: Span
  abort: AbortController
  status:
    | { kind: 'loading'; bars: number }
    | { kind: 'error'; message: string }
    /** funding：两段都算了、品种没有或关了（none）；有一段的历史不够或没取到，两段都改成不算。 */
    | { kind: 'done'; before: Segment; after: Segment; funding: 'same' | 'short' | 'failed' }
}

/** 一根 K 线多长：最近的两根隔多久。最后一根前面可能隔着周末，不能拿它跟前一根的间隔当长度。 */
const barLength = (times: readonly number[]) =>
  times.length > 1
    ? times.reduce((least, time, at) => (at > 0 ? Math.min(least, time - times[at - 1]!) : least), Infinity)
    : 0

/** 这些 K 线真实占着的时间，到最后一根收盘。从逐笔建的柱没有周期，按最近的两根隔多久算。 */
export const spanOf = (times: readonly number[], timeframe: string | null): Span => ({
  from: times[0]!,
  to: times.at(-1)! + Math.max(0, (timeframe ? barMs(timeframe) : barLength(times)) - 1),
})

/** 一份回测的读数，跟报告、优化表同一口径：收益含没平的，笔数只数平了的。 */
export function figuresOf(
  result: Pick<BacktestResult, 'trades' | 'equity' | 'fills' | 'ruined'>,
  times: readonly number[],
  capital: number,
  closes: readonly number[],
): Figures {
  const { trades, equity, ruined } = result
  const stats = reportStats(trades, equity, capital)
  const [from, to] = [times[0]!, times.at(-1)!]
  const days = (to - from + barLength(times)) / DAY
  const profit = stats.finalEquity - capital
  return {
    from,
    to,
    bars: times.length,
    days,
    profit,
    returnRate: profit / capital,
    drawdown: stats.maxDrawdown,
    drawdownRate: stats.maxDrawdownPct,
    trades: stats.count,
    avgTrade: stats.avgTrade,
    daily: days > 0 ? profit / capital / days : 0,
    leverage: leverageOf(result, closes),
    ruinedAt: ruined === undefined ? null : (times[ruined.bar] ?? null),
    ...(ruined && ruined.short > 0 ? { overdrawn: true } : {}),
  }
}

/** 曲线最多留几格，每格留最高和最低（起步值，待定）：半屏宽一格约 4 像素，尖峰和谷底不会丢。 */
const BUCKETS = 120

/** 净值曲线，写成离本金多少（比例），抽稀到画得下、存得下。 */
export function curveOf(equity: readonly number[], times: readonly number[], capital: number): CurvePoint[] {
  const size = Math.max(1, Math.ceil(equity.length / BUCKETS))
  const kept = new Set<number>([0, equity.length - 1])
  for (let start = 0; start < equity.length; start += size) {
    let [low, high] = [start, start]
    for (let at = start; at < Math.min(equity.length, start + size); at++) {
      if (equity[at]! < equity[low]!) low = at
      if (equity[at]! > equity[high]!) high = at
    }
    kept.add(low).add(high)
  }
  return [...kept]
    .filter((at) => at >= 0 && at < equity.length)
    .sort((a, b) => a - b)
    .map((at) => ({ time: times[at]!, value: Number((equity[at]! / capital - 1).toFixed(6)) }))
}

/** 优化时图表的周期；从逐笔建的柱取不到别的历史，是 null。 */
export const frameOf = ({ span, symbol }: Pick<StrategyRun, 'span' | 'symbol'>): string | null =>
  span && !span.chart ? span.slot.slice(symbol.length + 1) : null

/** 跟挑选用过的哪一段重叠；不重叠是 null。 */
export const overlapOf = (span: Span, used: readonly Span[]): Span | null =>
  used.find(({ from, to }) => span.from <= to && span.to >= from) ?? null

/** 按开盘时刻写的一段，真实占到最后一根收盘。拿它跟用过的比，才看得出大周期那根盖住了几根小周期的。 */
export const closing = ({ from, to }: Span, timeframe: string): Span => ({ from, to: to + barMs(timeframe) - 1 })

/** 跟 base 一样长、挨着它、没参与过挑选的两段：前面一段，和后面一段（到 latest 还不够长就没有）。used 是真实时刻。 */
export function freshSpans(
  base: Span,
  used: readonly Span[],
  timeframe: string,
  latest: number,
): { earlier: Span | null; later: Span | null } {
  const step = barMs(timeframe)
  const length = base.to - base.from + step
  const hitOf = (span: Span) => overlapOf(closing(span, timeframe), used)
  let earlier: Span = { from: base.from - length, to: base.from - step }
  for (let hit = hitOf(earlier); hit; hit = hitOf(earlier)) earlier = { from: hit.from - length, to: hit.from - step }
  let later: Span = { from: base.to + step, to: base.to + length }
  for (let hit = hitOf(later); hit; hit = hitOf(later)) later = { from: hit.to + 1, to: hit.to + 1 + length - step }
  return { earlier: earlier.from >= 0 ? earlier : null, later: later.to <= latest ? later : null }
}

/** 换段以后怎么样。keep 是日均收益还剩原来的几成。 */
export type Verdict = { kind: 'lossBefore' | 'none' | 'few' | 'lost' } | { kind: 'worse' | 'held'; keep: number }

export function verdictOf(before: Figures, after: Figures): Verdict {
  if (before.profit <= 0) return { kind: 'lossBefore' }
  if (after.trades === 0) return { kind: 'none' }
  if (after.profit <= 0) return { kind: 'lost' }
  if (after.trades < MIN_SAMPLE_TRADES) return { kind: 'few' }
  const keep = after.daily / before.daily
  return { kind: keep < 1 ? 'worse' : 'held', keep }
}

/** 拿几组不同的参数验过跟这段重叠的行情。 */
export const checkedCount = (span: Span, { checked }: UsedSpans): number =>
  new Set(checked.filter((item) => overlapOf(span, [item])).map(({ combo }) => combo)).size
