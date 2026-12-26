// SPDX-License-Identifier: AGPL-3.0-only
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { CRYPTO_FUNDING } from '@katanaview/market/wire/crypto'
import { serviceSources } from '../../connections/sources/service-sources'
import type { StrategyRun } from '../kit/order/strategy-runs'
import {
  costView,
  FUNDING_GAP,
  fundingCharges,
  type CostLevel,
  type FundingCover,
  type FundingRow,
} from '@katanaview/market/backtest-cost'
import { commissionReach, slippageScale, toBp } from './cost-model'
import { rerunCosts, sameCosts, spanOf, startCosts, updateCost, useCostEntry } from './cost-store'

/** 松手后等一会儿再重跑：连按方向键只跑最后一次。 */
const RERUN_DELAY = 200
const HOUR = 3_600_000

/** 资金费：现货没有（none）；接不上写原因，不当 0。 */
export type LeverFunding = { kind: 'none' } | { kind: 'loading' } | { kind: 'failed' } | FundingCover

function useFunding(run: StrategyRun, from: number | null, end: number): readonly FundingRow[] | 'loading' | 'failed' {
  const { symbol } = run
  const source = run.basis?.source ?? null
  // 每根新 K 线都会重跑，结算最密也是一小时一次：满一小时才再问。
  const until = Math.ceil(end / HOUR) * HOUR
  const key = JSON.stringify([source, symbol, from, until])
  const [got, setGot] = useState<{ key: string; rows: FundingRow[] | 'failed' } | null>(null)
  useEffect(() => {
    if (from === null) return
    const query = source === null ? null : serviceSources.query(source)
    const abort = new AbortController()
    const settle = (rows: FundingRow[] | 'failed') => {
      if (!abort.signal.aborted) setGot({ key, rows })
    }
    void (
      query
        ? query(CRYPTO_FUNDING.id, { symbol, from: from - FUNDING_GAP, to: until }, abort.signal)
        : Promise.reject(new Error('no source'))
    ).then(
      (table) =>
        settle(
          table.rows
            .flatMap((row) =>
              row.settled === true && typeof row.time === 'number' && typeof row.fundingRate === 'number'
                ? [{ time: row.time, rate: row.fundingRate }]
                : [],
            )
            .sort((a, b) => a.time - b.time),
        ),
      () => settle('failed'),
    )
    return () => abort.abort()
  }, [source, symbol, from, until, key])
  if (from === null) return []
  return got?.key === key ? got.rows : 'loading'
}

/** 成本拨杆的全部读数与动作；enabled 为假（A 股、没有请求可重跑）时是 null。 */
export function useCostLever(run: StrategyRun, enabled: boolean) {
  const entry = useCostEntry(run)
  const { request } = run
  const active = enabled && !!request && !request.ashare
  const { base, settled } = entry
  const span = active ? spanOf(request) : ''
  useEffect(() => {
    if (!active) return
    const costs = settled ?? startCosts(run)
    if (base && spanOf(base.request) === span && sameCosts(base.costs, costs)) return
    const timer = setTimeout(() => void rerunCosts(run), base ? RERUN_DELAY : 0)
    return () => clearTimeout(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 只看行情段和松手时的成本；base 变了是刚跑完
  }, [active, span, settled])

  const perpetual = run.symbol.includes('-PERP.')
  const bars = base?.request.bars
  const spacing = bars && bars.length > 1 ? bars[1]!.time - bars[0]!.time : 0
  const end = (bars?.at(-1)?.time ?? 0) + spacing
  const first = active && perpetual ? (base?.result.fills[0]?.time ?? null) : null
  const rows = useFunding(run, first, end)
  const funding = useMemo((): LeverFunding => {
    if (!perpetual) return { kind: 'none' }
    if (typeof rows === 'string') return { kind: rows }
    return base ? fundingCharges(base.result.fills, base.request.bars, rows, end) : { kind: 'loading' }
  }, [perpetual, rows, base, end])
  const charges = entry.funding && funding.kind === 'ok' ? funding.charges : null
  const { draft } = entry
  const { symbol } = run
  const start = useMemo(() => startCosts({ symbol, request }), [symbol, request])
  const costs = draft ?? start
  const tick = Number(request?.tickSize) || 0
  const view = useMemo(
    () =>
      base &&
      costView(base.result, {
        initialCapital: base.run.initialCapital,
        tick,
        was: base.costs,
        now: draft ?? start,
        funding: charges,
      }),
    [base, tick, draft, start, charges],
  )
  if (!active || !request) return null
  if (!base || !view) return { ready: false as const, state: entry.state, retry: () => void rerunCosts(run) }
  const traded = base.result.fills.reduce((sum, fill) => sum + fill.qty, 0)
  const scale = slippageScale(base.costs.slippage, tick, traded > 0 ? view.turnover / traded : 0)
  return {
    ready: true as const,
    state: entry.state,
    /** 现在这组数是服务真跑出来的，还是按原数量估的。 */
    exact: sameCosts(base.costs, costs),
    base,
    view,
    costs,
    tick,
    changed: !sameCosts(costs, start),
    /** 脚本没填手续费，现在用的是交易所的公开费率。 */
    assumed: start.assumed && sameCosts(costs, start),
    funding,
    fundingOn: entry.funding,
    commissionMax: commissionReach(toBp(base.costs.commission), view.breakEven),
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

/** 按拨杆现在的成本改过账的整份报告，回测面板每一页都看它；图慢一拍跟上，拖滑块不卡。 */
export function useCostedReport(run: StrategyRun, lever: CostLever | null) {
  const base = lever?.ready ? lever.base : null
  const view = lever?.ready ? lever.view : null
  const now = useMemo(() => {
    if (!base || !view) return null
    const { equity, trades, commission, slippage } = view
    const result = { ...base.result, equity, trades, costs: { commission, stamp: 0, transfer: 0, slippage } }
    return {
      report: { ...base.run, original: run, status: { kind: 'done', result } } satisfies StrategyRun as StrategyRun,
      grossEquity: view.grossEquity,
    }
  }, [base, view, run])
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
