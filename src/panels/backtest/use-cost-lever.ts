// SPDX-License-Identifier: AGPL-3.0-only
import { useDeferredValue, useEffect, useMemo } from 'react'
import { CRYPTO_FUNDING } from '@katanaview/market/wire/crypto'
import type { BacktestBreakEven, BacktestFunding } from '../../connections/sources/research'
import { serviceSources } from '../../connections/sources/service-sources'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { costView, FUNDING_GAP, type CostLevel } from '@katanaview/market/backtest-cost'
import { commissionReach, slippageScale, toBp } from './cost-model'
import {
  canCost,
  rerunCosts,
  sameCosts,
  searchBreakEven,
  spanOf,
  startCosts,
  updateCost,
  useCostEntry,
  wantedCosts,
  type FundingRow,
} from './cost-store'

/** 松手后等一会儿再重跑：连按方向键只跑最后一次。 */
const RERUN_DELAY = 200
const HOUR = 3_600_000

const isPerpetual = (run: StrategyRun) => run.symbol.includes('-PERP.')

/** 取整段行情的资金费历史，存进这份策略的状态。 */
function useFundingHistory(run: StrategyRun, active: boolean) {
  const source = run.basis?.source ?? null
  const wanted = active && isPerpetual(run)
  const from = wanted ? (run.times[0] ?? null) : null
  const spacing = run.times.length > 1 ? run.times[1]! - run.times[0]! : 0
  // 每根新 K 线都会重跑，结算最密也是一小时一次：满一小时才再问。
  const until = Math.ceil(((run.times.at(-1) ?? 0) + spacing) / HOUR) * HOUR
  useEffect(() => {
    if (!active) return
    if (!wanted || from === null) {
      updateCost(run, { history: 'none' })
      return
    }
    const query = source === null ? null : serviceSources.query(source)
    const abort = new AbortController()
    const settle = (history: FundingRow[] | 'failed') => {
      if (!abort.signal.aborted) updateCost(run, { history })
    }
    void (
      query
        ? query(CRYPTO_FUNDING.id, { symbol: run.symbol, from: from - FUNDING_GAP, to: until }, abort.signal)
        : Promise.reject(new Error('no source'))
    ).then(
      (table) => {
        const rates = new Map(
          table.rows.flatMap((row) =>
            row.settled === true && typeof row.time === 'number' && typeof row.fundingRate === 'number'
              ? [[row.time, row.fundingRate] as const]
              : [],
          ),
        )
        settle([...rates].sort(([a], [b]) => a - b))
      },
      () => settle('failed'),
    )
    return () => abort.abort()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- run 每次行情变化都是新对象，这里只看品种、数据源和起止
  }, [active, wanted, source, run.symbol, run.configKey, from, until])
}

/** 让一份策略的成本结果跟着行情、成本和资金费走。每个要显示的品种挂一个，不只是选中的那个。 */
export function CostKeeper({ run }: { run: StrategyRun }) {
  const entry = useCostEntry(run)
  const active = canCost(run)
  useFundingHistory(run, active)
  const span = active ? spanOf(run.request!) : ''
  const { base, history } = entry
  const { costs, funding } = wantedCosts(run, entry)
  const wanted = JSON.stringify([costs.commission, costs.slippage, funding])
  useEffect(() => {
    if (!active) return
    if (base && spanOf(base.request) === span && sameCosts(base.costs, costs) && base.funding === funding) return
    const timer = setTimeout(() => void rerunCosts(run), base ? RERUN_DELAY : 0)
    return () => clearTimeout(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 只看行情段、松手时的成本和资金费；base 变了是刚跑完
  }, [active, span, wanted])
  const ready = active && history !== 'loading'
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => void searchBreakEven(run), RERUN_DELAY)
    return () => clearTimeout(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 平衡点跟成本无关，只看行情段和资金费
  }, [ready, span, funding, run.configKey])
  return null
}

/** 资金费：现货没有（none）；接不上写原因，不当 0。 */
export type LeverFunding = { kind: 'none' } | { kind: 'loading' } | { kind: 'failed' } | BacktestFunding

/** 平衡点（bp）；at 是 null 表示一分成本不收也不赚。 */
export type LeverBreakEven = Omit<BacktestBreakEven, 'commission'> & {
  at: number | null
  /** 这个数带着重跑不会正好是零，前面要写「约」。 */
  about: boolean
}

/** 成本拨杆的全部读数与动作；enabled 为假（A 股、没有请求可重跑）时是 null。数据由 CostKeeper 取。 */
export function useCostLever(run: StrategyRun, enabled: boolean) {
  const entry = useCostEntry(run)
  const { request, symbol, commissionUnset } = run
  const active = enabled && canCost(run)
  const { base, draft, history } = entry
  const wanted = wantedCosts(run, entry)
  const start = useMemo(() => startCosts({ symbol, request, commissionUnset }), [symbol, request, commissionUnset])
  const costs = draft ?? start
  const tick = Number(request?.tickSize) || 0
  const charges = base?.result.funding?.kind === 'ok' ? base.result.funding.charges : NO_CHARGES
  const counted = entry.funding && base?.result.funding?.kind === 'ok'
  const view = useMemo(
    () =>
      base &&
      costView(
        { ...base.result, charges },
        { initialCapital: base.run.initialCapital, tick, was: base.costs, now: draft ?? start, funding: counted },
      ),
    [base, charges, counted, tick, draft, start],
  )
  if (!active || !request) return null
  if (!base || !view) return { ready: false as const, state: entry.state, retry: () => void rerunCosts(run) }
  const waiting = isPerpetual(run) && history === 'loading'
  const funding: LeverFunding = !isPerpetual(run)
    ? { kind: 'none' }
    : waiting
      ? { kind: 'loading' }
      : history === 'failed'
        ? { kind: 'failed' }
        : // 关掉时结果里没有资金费，历史还在，开关照样能打开。
          (base.result.funding ?? (entry.funding ? { kind: 'loading' } : { kind: 'ok', charges: [] }))
  const found = entry.breakEven
  const breakEven: LeverBreakEven | 'loading' | 'failed' =
    !found || found.funding !== wanted.funding
      ? 'loading'
      : found.value === 'failed'
        ? 'failed'
        : {
            ...found.value,
            at: found.value.commission === null ? null : toBp(found.value.commission),
            // 平衡点按「成本全是手续费」找。有滑点时，数量随权益走、止损止盈线随进场价走，换成滑点就不完全一样。
            about: !found.value.exact || (costs.slippage > 0 && (!found.value.fixed || request.exits !== undefined)),
          }
  const traded = base.result.fills.reduce((sum, fill) => sum + fill.qty, 0)
  const scale = slippageScale(base.costs.slippage, tick, traded > 0 ? view.turnover / traded : 0)
  return {
    ready: true as const,
    state: entry.state,
    /** 现在这组数是服务真跑出来的，还是按原数量估的。 */
    exact: sameCosts(base.costs, costs) && base.funding === wanted.funding && !(entry.funding && waiting),
    base,
    view,
    costs,
    tick,
    breakEven,
    changed: !sameCosts(costs, start),
    /** 脚本没填手续费，现在用的是交易所的公开费率。 */
    assumed: start.assumed && sameCosts(costs, start),
    funding,
    fundingOn: entry.funding,
    commissionMax: commissionReach(toBp(base.costs.commission), typeof breakEven === 'object' ? breakEven.at : null),
    slippageScale: scale,
    setFunding: (on: boolean) => updateCost(run, { funding: on }),
    drag: (change: Partial<CostLevel>) => updateCost(run, { draft: { ...costs, ...change } }),
    /** 松手：按现在的位置重跑。 */
    settle: (change: Partial<CostLevel> = {}) => {
      const next = { ...costs, ...change }
      updateCost(run, { draft: next, settled: next })
    },
    reset: () => updateCost(run, { draft: null, settled: null }),
    retry: () => void rerunCosts(run),
  }
}

const NO_CHARGES: Extract<BacktestFunding, { kind: 'ok' }>['charges'] = []

/** 按拨杆现在的成本改过账的整份报告，回测面板每一页都看它；图慢一拍跟上，拖滑块不卡。 */
export function useCostedReport(run: StrategyRun, lever: CostLever | null) {
  const base = lever?.ready ? lever.base : null
  const view = lever?.ready ? lever.view : null
  const exact = lever?.ready === true && lever.exact
  const now = useMemo(() => {
    if (!base || !view) return null
    const { equity, trades, commission, slippage } = view
    // 真跑出来的原样用：同一份策略在别的品种选中时看到的就是它。
    const { ruined: _ruined, ...rest } = base.result
    const result = exact
      ? base.result
      : { ...rest, equity, trades, costs: { commission, stamp: 0, transfer: 0, slippage } }
    return {
      report: { ...base.run, original: run, status: { kind: 'done', result } } satisfies StrategyRun as StrategyRun,
      grossEquity: view.grossEquity,
    }
  }, [base, view, run, exact])
  const costed = useDeferredValue(now)
  if (!lever) return { report: run, grossEquity: null }
  if (!lever.ready)
    return {
      report: typeof lever.state === 'object' ? run : { ...run, status: { kind: 'running' } as const },
      grossEquity: null,
    }
  // 换了策略或品种：慢一拍的那份还是上一个的。
  return costed && costed.report.key === run.key && costed.report.configKey === run.configKey ? costed : now!
}

export type CostLever = NonNullable<ReturnType<typeof useCostLever>>
export type ReadyLever = Extract<CostLever, { ready: true }>
