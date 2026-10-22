// SPDX-License-Identifier: AGPL-3.0-only
import type { JournalRow } from './journal.ts'
import { filterRows, type JournalFilter } from './journal-filter.ts'
import { computeStats, type JournalStats, type StatsOptions } from './journal-stats.ts'
import { dec, ZERO, type Dec } from './num.ts'
import type { Account, ReplayMeta } from './types.ts'

// 一次回放交易的报告（#253，照 TradingView Replay Trading 面板的五个页签：Overview、Performance、Trades analysis、
// Risk/performance ratios、List of trades；2026-10-11 读自其帮助中心 support/solutions/43000691889，只列了页签名，
// 每页里的具体指标帮助中心没写，下面各页放哪些是我们按交易日志已有的指标挑的，TradingView 里是不是同样几项：待核对）。
// 用户定的：统计与交易日志用同一套算法。所以这里不自己算盈亏、胜率、回撤：行是交易日志的行（ledger.journalRows），
// 按账户过滤用的是交易日志的 filterRows，统计就是 journal-stats 的 computeStats；这里只多做两件事：
// 把行按多头 / 空头再分一份（TradingView 的绩效页是 All / Long / Short 三列），以及把起始资金摆进权益曲线里。
// 权益曲线只含已平盈亏（跟交易日志同口径；台账没有行情，浮动盈亏在面板上单列、读 Gateway 的持仓）。
// 回撤占初始资金的比例是我们加的读法（TradingView 的 Max drawdown 怎么取分母：待核对），没设初始资金时不给比例。

export type ReplaySide = 'all' | 'long' | 'short'
export const REPLAY_SIDES: readonly (readonly [ReplaySide, string])[] = [
  ['all', '全部'],
  ['long', '多头'],
  ['short', '空头'],
]

export type EquityPoint = { time: number; equity: Dec }

export type ReplayReport = {
  accountId: string
  name: string
  currency: string
  meta: ReplayMeta
  /** 本次回放交易的日志行（跟交易日志里按这个账户过滤出来的是同一批）。 */
  rows: JournalRow[]
  stats: Record<ReplaySide, JournalStats>
  /** 初始资金；没设是 null。 */
  cash: Dec | null
  /** 权益曲线：起点是（回放起点，初始资金或 0），之后每笔平仓一个点；只含已平盈亏。 */
  equity: EquityPoint[]
  /** 初始资金 + 已平净盈亏；没设初始资金时是 null（只剩盈亏，不叫权益）。 */
  finalEquity: Dec | null
  /** 已平净盈亏 ÷ 初始资金；没设初始资金或初始资金为 0 时 null。 */
  returnRatio: number | null
  /** 最大回撤 ÷ 初始资金；同上。 */
  drawdownRatio: number | null
}

const ACCOUNT_ONLY: Omit<JournalFilter, 'account'> = {
  period: 'all',
  from: '',
  to: '',
  instrument: '',
  playbook: '',
  source: '',
  fills: '',
}

/** 这个账户的日志行：交易日志的过滤（filterRows）按账户筛，时段不限。 */
export const accountRows = (rows: readonly JournalRow[], accountId: string, options: StatsOptions): JournalRow[] =>
  filterRows(rows, { ...ACCOUNT_ONLY, account: accountId }, 0, options.clock)

export function buildReplayReport(
  account: Account,
  journalRows: readonly JournalRow[],
  options: StatsOptions,
): ReplayReport | null {
  const meta = account.replay
  if (!meta) return null
  const rows = accountRows(journalRows, account.id, options).filter((row) => row.pnlCurrency === account.currency)
  const stats: Record<ReplaySide, JournalStats> = {
    all: computeStats(account.currency, rows, options),
    long: computeStats(
      account.currency,
      rows.filter((row) => row.direction === 'long'),
      options,
    ),
    short: computeStats(
      account.currency,
      rows.filter((row) => row.direction === 'short'),
      options,
    ),
  }
  const cash = meta.cash === null ? null : dec(meta.cash)
  const base = cash ?? ZERO
  const equity: EquityPoint[] = [
    { time: meta.start, equity: base },
    ...stats.all.curve.map((point) => ({ time: point.time, equity: base.plus(point.equity) })),
  ]
  const positiveCash = cash !== null && cash.gt(0) ? cash : null
  return {
    accountId: account.id,
    name: account.name,
    currency: account.currency,
    meta,
    rows,
    stats,
    cash,
    equity,
    finalEquity: cash === null ? null : cash.plus(stats.all.netPnl),
    returnRatio: positiveCash ? stats.all.netPnl.div(positiveCash).toNumber() : null,
    drawdownRatio: positiveCash ? stats.all.maxDrawdown.div(positiveCash).toNumber() : null,
  }
}
