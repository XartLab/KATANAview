// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, type Dec } from '@katanaview/ledger'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import type { AccountRow } from './ledger-view'

// 台账面板顶上的账户条（照 TradingView 新版账户管理器的那一排，2026-12-17 截图）：浮动盈亏、已平盈亏、权益、占用保证金、可用资金、保证金余量。
// 盈亏与余额跟账户表同一份（accountRows：台账的成交 + 界面的实时价，和仓位表的浮盈一致）；占用、可用、维持保证金是网关算的（margin.account，
// 跟下单前的保证金预估同一份），现货没有保证金，这几项按网关给的写。读不到的项是 null，界面写「—」，不拿别的数顶。
// 权益 = 余额 + 浮动盈亏。保证金余量 = (权益 − 维持保证金) ÷ 权益：离强平还有多少（没有仓位是 100%）。TradingView 的 Margin buffer 口径帮助中心没写：待核对。

export type StripValues = {
  unrealized: Dec | null
  realized: Dec | null
  equity: Dec | null
  margin: Dec | null
  available: Dec | null
  /** 0–1 的比例；权益不是正数、缺维持保证金是 null。 */
  buffer: number | null
}

const read = (value: string | null | undefined): Dec | null => (value == null ? null : parseDec(value))

export function stripValues(
  view: AccountMarginView | null,
  row: Pick<AccountRow, 'balance' | 'closedPnl' | 'openPnl'> | undefined,
): StripValues {
  const unrealized = read(row?.openPnl)
  const balance = read(row?.balance)
  const equity = balance && unrealized ? balance.plus(unrealized) : null
  const maintenance = read(view?.maintenance)
  const cross = read(view?.crossMargin)
  const isolated = read(view?.isolatedMargin)
  return {
    unrealized,
    realized: read(row?.closedPnl),
    equity,
    margin: cross && isolated ? cross.plus(isolated) : null,
    available: read(view?.available),
    buffer: equity && maintenance && equity.gt(0) ? equity.minus(maintenance).div(equity).toNumber() : null,
  }
}
