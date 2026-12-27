// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, type Dec } from '@katanaview/ledger'
import { isTradingDay, localClock, previousTradingDay } from '@katanaview/market/rules'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import type { AccountRow } from './ledger-view'

// 台账面板顶上的账户条（照 TradingView 新版账户管理器的那一排，2026-12-17 截图）：浮动盈亏、已平盈亏、权益、占用保证金、可用资金、保证金余量。
// 盈亏与余额跟账户表同一份（accountRows：台账的成交 + 界面的实时价，和仓位表的浮盈一致）；占用、可用、维持保证金是网关算的（margin.watch 推来的快照，
// 跟下单前的保证金预估同一份），现货没有保证金，这几项按网关给的写。读不到的项是 null，界面写「—」，不拿别的数顶。
// 权益 = 余额 + 浮动盈亏。保证金余量、到没到强平线照服务给的写，这里不算（口径见 packages/execution/src/margin.ts 的 buffer）。

export type StripValues = {
  unrealized: Dec | null
  realized: Dec | null
  equity: Dec | null
  margin: Dec | null
  available: Dec | null
  /** 保证金余量，1 是 100%；服务算好的，读不到是 null。 */
  buffer: number | null
  /** 已经到强平线：跟余量出自同一份快照，两个不会矛盾。 */
  reached: boolean
}

const read = (value: string | null | undefined): Dec | null => (value == null ? null : parseDec(value))

/** 账户条上画哪几格：保证金口径（加密、保证金账户）与现金账户口径（A 股模拟盘，#3044：没有保证金，不画占用保证金与保证金余量）。 */
export const STRIP_ITEMS = {
  margin: ['unrealized', 'realized', 'equity', 'margin', 'available', 'buffer'],
  cash: ['unrealized', 'realized', 'equity', 'cash', 'marketValue', 'available'],
} as const

/**
 * 现金账户（A 股模拟盘）的读数，都取服务那份快照：现金 = 余额 − 持仓成本，持仓市值 = 权益 − 现金，可用再扣挂着的买单。
 * 快照没到、缺价的项是 null。
 */
export function cashStripValues(view: Pick<AccountMarginView, 'equity' | 'marginFunds' | 'spotAvailable'> | null) {
  const equity = read(view?.equity)
  const cash = read(view?.marginFunds)
  return { equity, cash, marketValue: equity && cash ? equity.minus(cash) : null, available: read(view?.spotAvailable) }
}

export function stripValues(
  view: AccountMarginView | null,
  row: Pick<AccountRow, 'balance' | 'closedPnl' | 'openPnl'> | undefined,
): StripValues {
  // 有快照照快照写；没有快照的账户（交易所）按账户表那一行。快照还没到时那一行的浮动盈亏也是空的
  // 权益、浮盈亏、可用、占用、余量整组出自同一份快照：台账先变时整组留着上一份，不跟新仓位的数混
  const unrealized = read(view ? view.unrealized : row?.openPnl)
  const balance = read(row?.balance)
  const equity = view ? read(view.equity) : balance && unrealized ? balance.plus(unrealized) : null
  const cross = read(view?.crossMargin)
  const isolated = read(view?.isolatedMargin)
  return {
    unrealized,
    realized: read(row?.closedPnl),
    equity,
    margin: cross && isolated ? cross.plus(isolated) : null,
    available: read(view?.available),
    buffer: view?.buffer == null ? null : Number(view.buffer),
    reached: view?.reached === true,
  }
}

/**
 * A 股模拟盘的权益、浮动盈亏是「估」还是定版（#3044，TSP P12）：交易日 09:15（开盘集合竞价起）到 15:05（定版时刻，同净值页的 settledAt，#2728）
 * 之间按最新价估，标「估」并写按哪一刻的价；别的时候行情停在最近一个交易日的收盘上，跟那天 15:05 的定版点同一个价，写「定版」与那一天。
 * 交易日与时区按市场包的规则（沪深的休市日历）。不是 A 股的账户（加密 7×24）没有这一分，返回 null。
 */
export function intradayMark(time: number): { kind: 'estimate' } | { kind: 'settled'; day: string } {
  const { date, clock } = localClock(time, ASHARE_ZONE)
  const trading = isTradingDay(date, ASHARE_CALENDAR)
  if (trading && clock >= ESTIMATE_FROM && clock < SETTLE_AT) return { kind: 'estimate' }
  return { kind: 'settled', day: trading && clock >= SETTLE_AT ? date : previousTradingDay(date, ASHARE_CALENDAR) }
}
const ASHARE_ZONE = 'Asia/Shanghai'
const ASHARE_CALENDAR = 'cn'
/** 开盘集合竞价开始（rules-cn.ts 的沪深时段第一段）。 */
const ESTIMATE_FROM = '09:15'
/** 每日定版（nav-view.ts settleOf：收盘 15:00，留 5 分钟给上游落定）。 */
const SETTLE_AT = '15:05'
