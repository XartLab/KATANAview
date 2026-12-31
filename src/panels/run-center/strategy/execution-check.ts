// SPDX-License-Identifier: AGPL-3.0-only
import { type ReconcileRun, type Fee, sumFees, dec, parseDec, canon } from '@katanaview/ledger'
import type { CheckRow } from '../../ledger-tables/fill-check'
import type { ExecutionRow } from './execution-monitor'
import { leafKeys } from './interval-cost'
import { instanceKey, orderKey } from './selection'
import type { BoardOrder, StrategyInstance } from './types'

export type CheckSelection = { account: string; id: string } | null

// 台账按写入次序返回。默认跟最近一次成交核对，选中历史批次后保留其身份，不能跟着心跳变成下一次核对。
export function selectCheckRun<T extends Pick<ReconcileRun, 'accountId' | 'layer' | 'id'>>(
  all: readonly T[],
  account: string,
  selected: CheckSelection,
) {
  const runs = all.filter((run) => run.accountId === account && run.layer === 'trades').reverse()
  const picked = selected?.account === account ? runs.find((run) => run.id === selected.id) : null
  return { runs, run: picked ?? runs[0], historical: !!picked && picked !== runs[0] }
}

/** 一笔成交可能同时错数量、价格和费用。只把已知同币手续费相减，不给漏单估价。 */
export function checkSummary(run: Pick<ReconcileRun, 'status' | 'diffs' | 'gaps'>) {
  const trades = new Set<string>()
  let known = true
  const fees: Fee[] = []
  let feeCurrencyKnown = true
  for (const diff of run.diffs) {
    if (diff.theirId) trades.add(diff.theirId)
    else known = false
    if (diff.kind === 'currency') feeCurrencyKnown = false
    if (diff.kind !== 'fee') continue
    const { ours, theirs } = diff.currency ?? {}
    const currency = theirs || ours
    if (!currency || currency.includes('+') || (theirs && ours && theirs !== ours)) {
      feeCurrencyKnown = false
      continue
    }
    const ledger = parseDec(diff.ours ?? '0'),
      reported = parseDec(diff.theirs)
    if (ledger && reported) fees.push({ kind: 'commission', currency, amount: canon(reported.minus(ledger)) })
    else feeCurrencyKnown = false
  }
  return {
    count: known ? trades.size : null,
    fees: feeCurrencyKnown ? sumFees(fees).filter((x) => !dec(x.amount).isZero()) : [],
    incomplete: run.status === 'incomplete' || !!run.gaps?.length,
  }
}

type Target = { instance: StrategyInstance; order: BoardOrder; rows: CheckRow[] }

// checkRows 已把成交映射到台账原单。只沿同一账户、唯一台账 ID 回到实例，绝不拿交易所号或简称猜。
export function checkTargets(instances: readonly StrategyInstance[], account: string, rows: readonly CheckRow[]) {
  const targets = new Map<string, Target | null>()
  for (const instance of instances) {
    if (!account || instance.ledgerAccountId !== account) continue
    const keys = new Set<string>()
    const duplicates = new Set<string>()
    for (const order of instance.orders) {
      const key = orderKey(order)
      if (keys.has(key)) duplicates.add(key)
      keys.add(key)
    }
    for (const order of instance.orders) {
      const id = order.ledgerId
      if (!id) continue
      const ambiguous = targets.has(id) || duplicates.has(orderKey(order)) || order.strategyId !== instance.id
      targets.set(id, ambiguous ? null : { instance, order, rows: [] })
    }
  }
  for (const row of rows) {
    if (row.orderId) targets.get(row.orderId)?.rows.push(row)
  }
  return targets
}

export function unmatchedChecks(targets: ReturnType<typeof checkTargets>, rows: readonly CheckRow[]) {
  return rows.flatMap((row) => {
    if (row.orderId && targets.get(row.orderId)) return []
    const issue = !row.orderId ? 'unknown' : targets.has(row.orderId) ? 'conflict' : 'unlinked'
    return [{ row, issue }]
  })
}

export function orderCheck(
  targets: ReturnType<typeof checkTargets>,
  instance: StrategyInstance,
  orders: readonly ExecutionRow[],
  current: ExecutionRow,
) {
  // 母单可查看已核实的下级成交。父子关系本身有冲突时，只显示本单直接关联的记录。
  const keys = current.problem === 'conflict' ? new Set<string>() : leafKeys(orders, current)
  keys.add(current.key)
  const linked = new Map<string, Target>()
  const robot = instanceKey(instance)
  for (const [id, target] of targets) {
    if (target && instanceKey(target.instance) === robot && keys.has(orderKey(target.order))) linked.set(id, target)
  }
  const times = instance.fills
    .filter((fill) => fill.strategyId === instance.id && keys.has(orderKey(fill)))
    .map((fill) => fill.tsEvent)
  return { linked, times }
}

// 重连只核对当时的成交窗口。即使账户结论正常，也不能据此断言本单已对上。
export function checkCoverage(
  run: Pick<ReconcileRun, 'from' | 'to' | 'status' | 'gaps'>,
  order: BoardOrder,
  times: readonly (number | null)[],
) {
  const reports = [order.submittedAt, order.tsLast, order.endTime, ...times]
  if (reports.some((time) => time != null && time > run.to)) return 'newer'
  if (times.some((time) => time != null && time < run.from) || (order.endTime != null && order.endTime < run.from))
    return 'earlier'
  if (run.status === 'incomplete' || run.gaps?.length) return 'incomplete'
  if (!times.length || times.some((time) => time == null)) return 'unknown'
  return 'window'
}
