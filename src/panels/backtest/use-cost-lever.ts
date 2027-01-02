// SPDX-License-Identifier: AGPL-3.0-only
import { useDeferredValue, useEffect, useEffectEvent, useMemo } from 'react'
import { costView, type CostLevel } from '@katanaview/market/backtest-cost'
import type { BacktestBreakEven, BacktestFunding, BacktestResult } from '../../connections/sources/research'
import type { BacktestCosts } from '../kit/order/backtest-setup'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { commissionReach, slippageScale, toBp } from './cost-model'
import { breakEvenId, canCost, searchBreakEven, updateCost, useCostEntry } from './cost-store'

/** 改一个品种的成本：存进图表设置，图上跟着重跑。undefined 的那项退回默认。 */
export type SaveCosts = (change: { [K in keyof BacktestCosts]: BacktestCosts[K] | undefined }) => void

/** 找一份策略的平衡点。看着的那份挂一个就够。 */
export function CostKeeper({ run }: { run: StrategyRun }) {
  const id = canCost(run) && !run.updating ? breakEvenId(run) : null
  const { breakEven } = useCostEntry(run.key)
  const found = breakEven?.id === id
  const search = useEffectEvent((signal: AbortSignal) => void searchBreakEven(run, signal))
  useEffect(() => {
    if (id === null || found) return
    const abort = new AbortController()
    search(abort.signal)
    return () => abort.abort()
  }, [id, found])
  return null
}

/** 资金费：现货没有（none）；接不上写原因，不当 0。 */
export type LeverFunding = { kind: 'none' } | { kind: 'off' } | { kind: 'failed' } | BacktestFunding

/** 平衡点（bp）；at 是 null 表示一分成本不收也不赚。 */
export type LeverBreakEven = Omit<BacktestBreakEven, 'commission'> & {
  at: number | null
  /** 这个数带着重跑不会正好是零，前面要写「约」。 */
  about: boolean
}

const levelOf = (run: StrategyRun): CostLevel =>
  run.request
    ? {
        commission: run.request.strategy.commission_percent,
        slippage: run.request.strategy.slippage_ticks,
      }
    : {
        commission: run.costs?.commission ?? 0,
        slippage: run.costs?.slippage ?? 0,
      }
const same = (a: CostLevel, b: CostLevel) => a.commission === b.commission && a.slippage === b.slippage

/** 成本拨杆的全部读数与动作；enabled 为假，或是 A 股、不支持的固定佣金 Pine 时是 null。 */
export function useCostLever(run: StrategyRun, enabled: boolean, save: SaveCosts) {
  const { draft: saved, breakEven: found } = useCostEntry(run.key)
  const result = enabled && canCost(run) && run.status.kind === 'done' ? run.status.result : null
  const draft = saved !== null && saved.of === result ? saved.costs : null
  const { initialCapital, request } = run
  const tick = request ? Number(request.tickSize) || 0 : run.pineScript?.tick || run.pineMarket?.tickSize || 0
  const view = useMemo(() => {
    if (!result) return null
    const was = levelOf(run)
    const counted = result.funding?.kind === 'ok'
    const charges = result.funding?.kind === 'ok' ? result.funding.charges : []
    return costView({ ...result, charges }, { initialCapital, tick, was, now: draft ?? was, funding: counted })
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 成本跟着 result 走
  }, [result, draft, initialCapital, tick])
  if (!result || !view) return null
  const was = levelOf(run)
  const costs = draft ?? was
  const from = run.costs?.funding ?? 'none'
  const funding: LeverFunding = from === 'wanted' ? (result.funding ?? { kind: 'ok', charges: [] }) : fundingKind[from]
  const breakEven: LeverBreakEven | 'loading' | 'failed' =
    found?.id !== breakEvenId(run)
      ? 'loading'
      : found.value === 'failed'
        ? 'failed'
        : {
            ...found.value,
            at: found.value.commission === null ? null : toBp(found.value.commission),
            // 平衡点按「成本全是手续费」找。有滑点时，数量随权益走、止损止盈线随进场价走，换成滑点就不完全一样。
            about:
              !found.value.exact ||
              (costs.slippage > 0 && (!found.value.fixed || run.origin === 'pine' || request?.exits !== undefined)),
          }
  const traded = result.fills.reduce((sum, fill) => sum + fill.qty, 0)
  const scale = slippageScale(was.slippage, tick, traded > 0 ? view.turnover / traded : 0)
  return {
    /** 现在这组数是引擎真跑出来的，还是按原数量估的。 */
    exact: same(was, costs) && !run.updating,
    updating: run.updating === true,
    run,
    result,
    view,
    costs,
    tick,
    breakEven,
    changed: run.costs?.commissionFrom === 'user' || run.costs?.slippageFrom === 'user',
    funding,
    commissionMax: commissionReach(toBp(was.commission), typeof breakEven === 'object' ? breakEven.at : null),
    slippageScale: scale,
    setFunding: (on: boolean) => save({ funding: on ? undefined : false }),
    drag: (change: Partial<CostLevel>) =>
      updateCost(run.key, { draft: { of: result, costs: { ...costs, ...change } } }),
    /** 松手：存进图表设置，图上按它重跑。只存拖过的那一项，没动的照旧跟着脚本或交易所。 */
    settle: (change: Partial<CostLevel>) => {
      updateCost(run.key, { draft: { of: result, costs: { ...costs, ...change } } })
      save(change)
    },
    reset: () => {
      updateCost(run.key, { draft: null })
      save({ commission: undefined, slippage: undefined })
    },
  }
}

const fundingKind = {
  none: { kind: 'none' },
  engine: { kind: 'none' },
  off: { kind: 'off' },
  failed: { kind: 'failed' },
} as const satisfies Record<string, LeverFunding>

/** 按拨杆现在的位置改过账的整份报告，回测面板每一页都看它；图慢一拍跟上，拖滑块不卡。 */
export function useCostedReport(run: StrategyRun, lever: CostLever | null) {
  const view = lever?.view ?? null
  const result = lever?.result ?? null
  const exact = !lever || same(levelOf(run), lever.costs)
  const now = useMemo(() => {
    if (!result || !view) return null
    if (exact) return { report: run, grossEquity: view.grossEquity }
    const { equity, trades, commission, slippage } = view
    const { ruined: _ruined, ...rest } = result
    const costs = { commission, stamp: 0, transfer: 0, slippage }
    // 估算里亏光了就停在 0，跟重跑出来的一样。
    const broke = equity.findIndex((value) => value <= 0)
    const stopped = broke < 0 ? equity : equity.map((value, index) => (index < broke ? value : 0))
    const estimate: BacktestResult = { ...rest, equity: stopped, trades, costs }
    return {
      // 改之前的那份还是按原来的成本算的，重跑完再比。
      report: {
        ...run,
        before: undefined,
        status: { kind: 'done', result: estimate },
      } satisfies StrategyRun as StrategyRun,
      grossEquity: view.grossEquity,
    }
  }, [result, view, run, exact])
  const costed = useDeferredValue(now)
  if (!now) return { report: run, grossEquity: null }
  // 换了策略、品种或成本：慢一拍的那份还是上一个的。
  return costed && costed.report.key === run.key && costed.report.configKey === run.configKey ? costed : now
}

export type CostLever = NonNullable<ReturnType<typeof useCostLever>>
