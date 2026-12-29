// SPDX-License-Identifier: AGPL-3.0-only
import { textHash } from '../../analysis/text-hash'
import type { BacktestExits } from '../../connections/sources/research'
import type { RunCosts } from '../kit/order/backtest-costs'
import { NO_EXITS, type StrategyRun } from '../kit/order/strategy-runs'
import { leverageApart } from './leverage-model'
import { curveOf, figuresOf, frameOf, type CurvePoint, type Figures } from './proof-model'

// 存下来比的回测：只存读数、条件和抽稀过的净值曲线，不存 K 线和成交。

export type KeptRun = {
  /** 条件加结果的指纹：同一份回测存两次还是一份。 */
  id: string
  title: string
  /** 参数写成的一行字。 */
  params: string
  symbol: string
  timeframe: string | null
  capital: number
  exits: BacktestExits
  costs: RunCosts | null
  ashare: boolean
  fundingShort: boolean
  figures: Figures
  curve: CurvePoint[]
}

const made = new WeakMap<StrategyRun, KeptRun>()

/** 跑完了的回测写成能存的样子；没跑完、正在重算是 null。同一份只抽一次曲线，面板重画时不重算。 */
export function keptRun(run: StrategyRun, title: string, params: string): KeptRun | null {
  const known = made.get(run)
  if (known?.title === title && known.params === params) return known
  const kept = make(run, title, params)
  if (kept) made.set(run, kept)
  return kept
}

function make(run: StrategyRun, title: string, params: string): KeptRun | null {
  const { status, times, initialCapital, exits = NO_EXITS } = run
  if (status.kind !== 'done' || run.updating || times.length === 0) return null
  const { result } = status
  const figures = figuresOf(result, times, initialCapital, run.prices?.closes ?? [])
  const { from, to, profit, trades, drawdown } = figures
  const costs = run.costs ?? null
  const ashare = run.constraints?.kind === 'applied'
  const fundingShort = result.funding?.kind === 'missing'
  // 成本写实际算进去的：资金费这次没取到、下次取到了，盈亏可能一样，也不是同一份。
  const spent = partOf.costs({ costs, ashare, fundingShort })
  const parts = [run.symbol, run.asked, spent, exits, run.span?.slot, from, to, profit, trades, drawdown]
  return {
    id: textHash(JSON.stringify(parts)),
    title,
    params,
    symbol: run.symbol,
    timeframe: frameOf(run),
    capital: initialCapital,
    exits,
    costs,
    ashare,
    fundingShort,
    figures,
    curve: curveOf(result.equity, times, initialCapital),
  }
}

export type Difference = 'symbol' | 'span' | 'costs' | 'capital' | 'exits' | 'leverage'

const partOf = {
  symbol: (run: KeptRun) => run.symbol,
  span: ({ timeframe, figures: { from, to } }: KeptRun) => [timeframe, from, to],
  costs: ({ costs, ashare, fundingShort }: Pick<KeptRun, 'costs' | 'ashare' | 'fundingShort'>) => [
    costs?.fixed ? [costs.fixed.mode, costs.fixed.amount] : costs?.commission,
    costs?.slippage,
    costs?.funding === 'wanted' && !fundingShort,
    ashare,
  ],
  capital: (run: KeptRun) => run.capital,
  exits: ({ exits }: KeptRun) => [exits.stopLossPercent, exits.takeProfitPercent, exits.maxHoldDays],
}

/** 勾选的几份里哪些条件不一样；有一样就不能直接比收益。 */
export const differences = (runs: readonly KeptRun[]): Difference[] => [
  ...(Object.keys(partOf) as (keyof typeof partOf)[]).filter(
    (key) => new Set(runs.map((run) => JSON.stringify(partOf[key](run)))).size > 1,
  ),
  ...(leverageApart(runs.map(({ figures }) => figures.leverage)) ? (['leverage'] as const) : []),
]
