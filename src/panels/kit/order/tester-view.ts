// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { BacktestTrade, BacktestResult } from '../../../connections/sources/research'
import type { StrategyRun } from './strategy-runs'

// OpenMarket Reading the Strategy Tester「On the chart」（#637，2026-12-27）。
export const CLUSTER_THRESHOLD = 150
export type MarkerStyle = 'arrow' | 'bubble' | 'badge'
type View = {
  /** 正在试的一组参数：图上的买卖点先换成它的。key 是哪份策略。 */
  trial?: { key: string; result: BacktestResult } | undefined
  comparing?: boolean
  hover?: { run: StrategyRun; trade: BacktestTrade } | undefined
  markers?: Record<string, { hidden: boolean; style: MarkerStyle }>
  projection?: { key: string; kind: 'funding' | 'margin' } | undefined
}
const views = new Map<string, View>()
const listeners = new Set<() => void>()
const empty: View = {}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function useTesterView(chartId: string) {
  return useSyncExternalStore(subscribe, () => views.get(chartId) ?? empty)
}
export function changeTesterView(chartId: string, change: View | null) {
  if (change) views.set(chartId, { ...views.get(chartId), ...change })
  else views.delete(chartId)
  for (const fn of listeners) fn()
}
export function fundingCurve(run: StrategyRun) {
  const funding = run.status.kind === 'done' && run.status.result.funding
  if (!funding || funding.kind !== 'ok' || !run.times.length) return null
  const values = Array<number>(run.times.length).fill(0)
  for (const charge of funding.charges) values[charge.bar] = values[charge.bar]! + charge.amount
  for (let i = 1; i < values.length; i++) values[i] = values[i]! + values[i - 1]!
  return values
}

/** 按引擎的成交顺序还原每根收盘后的净持仓。 */
export function eachPosition(
  { fills, equity }: Pick<BacktestResult, 'fills' | 'equity'>,
  visit: (bar: number, held: number) => void,
) {
  let held = 0,
    next = 0
  for (let bar = 0; bar < equity.length; bar++) {
    for (; next < fills.length && fills[next]!.bar <= bar; next++) {
      const { side, qty } = fills[next]!
      held += side === 'buy' ? qty : -qty
    }
    visit(bar, held)
  }
}

// Pine broker.rs:364–370（2026-12-27）：收盘所需保证金，不代表账户实缴余额。
export function marginCurve(run: StrategyRun) {
  if (run.status.kind !== 'done' || !run.prices || !run.times.length) return null
  const { result } = run.status
  const { margin } = result
  const { closes } = run.prices
  if (!margin || closes.length !== run.times.length || result.equity.length !== closes.length) return null
  const values: number[] = []
  eachPosition(result, (bar, held) => {
    const rate = held > 0 ? margin.long : margin.short
    if (held === 0) values.push(0)
    else if (rate > 0 && closes[bar]! > 0) values.push(Math.abs(held) * closes[bar]! * (rate / 100))
  })
  return values.length === closes.length ? values : null
}
