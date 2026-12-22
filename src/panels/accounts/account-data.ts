// SPDX-License-Identifier: AGPL-3.0-only
// 从 design/account-board/use-account-data.ts 移入（2026-12-22）。实盘和交易所模拟盘只认场所快照，
// 独立模拟账本才读宿主的保证金快照。这里没有发委托、撤单或改杠杆的入口。
import type { Order, Position } from '@katana-ui/react/blocks'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { bookLeaves, dec, type Account, type AccountSummary, type BookInput, type Trade } from '@katanaview/ledger'
import { feeText, instrumentCode } from '../ledger-tables/ledger-view'

export function selectedAccount(accounts: readonly Account[], selectedId: unknown, trading?: Account | null) {
  if (selectedId) return accounts.find((item) => item.id === selectedId)
  // 未手选过查看账户时，优先看下单面板正在用的非实盘账户。实盘仍需要明确选择。
  if (trading && trading.source !== 'live') return trading
  return accounts.find((item) => item.source !== 'live')
}

// 保证金由宿主给，应用不引入网关和场所（ADR 0029）。当前服务只有账户读数，
// 宿主若另有逐仓位明细才填强平价与保证金，不能从汇总读数反推。
type MarginSnapshot = AccountMarginView & {
  positions?: readonly {
    ref: string
    initialMargin: string | null
    liquidationPrice: string | null
    leverage: number
  }[]
}

export function marginAccountId(account?: Account, summary?: AccountSummary) {
  if (!account || account.venue || account.external) return null
  if (account.source !== 'paper' && account.source !== 'replay' && account.source !== 'sim') return null
  if (account.source === 'replay' && typeof account.replay?.cash !== 'string') return null
  return summary?.cashflows.some((flow) => flow.currency === account.currency) ? account.id : null
}

// KatanaUI 0.8.0 的价格、浮盈和权益必填数字，缺值到组件边界才用 NaN，格式化为「—」。
// 不让 Number(null) 变出 0，也不显示缺项的合计或风险等级。
const numberOrMissing = (value: string | null | undefined) => (value == null ? Number.NaN : Number(value))
const nullable = (value: string | null | undefined) => (value == null ? null : Number(value))

export function accountDetails(
  input: BookInput,
  account: Account,
  summary: AccountSummary | undefined,
  snapshot: MarginSnapshot | null = null,
) {
  const active = input.liveOrders.filter((o) => o.accountId === account.id).sort((a, b) => b.createdAt - a.createdAt)
  const mine = {
    ...input,
    accounts: [account],
    positions: input.positions.filter((p) => p.accountId === account.id),
    liveOrders: active,
  }
  const held = bookLeaves(mine).filter((p) => p.held)
  const venue = account.venue?.balances?.items.find((item) => item.ccy === account.currency)
  const margin =
    snapshot?.fundsKnown &&
    snapshot.accountId === marginAccountId(account, summary) &&
    snapshot.currency === account.currency
      ? snapshot
      : null
  const byRef = new Map(margin?.positions?.map((item) => [item.ref, item]))
  const usedMargin =
    margin && margin.crossMargin !== null && margin.isolatedMargin !== null && margin.reserved !== null
      ? dec(margin.crossMargin).plus(margin.isolatedMargin).plus(margin.reserved).toNumber()
      : Number.NaN
  // 有账户摘要不等于已收到场所快照。还没有仓位记录时，不能把缺报当作零浮盈。
  const external = account.venue || account.external || account.source === 'live'
  const uncertain = account.venue?.hedge || account.venue?.mismatch.length
  const pnl =
    uncertain ||
    (!held.length && (external ? !venue : !summary)) ||
    held.some((p) => p.openPnl === null || p.currency !== account.currency)
      ? Number.NaN
      : held.reduce((sum, p) => sum.plus(p.openPnl!), dec('0')).toNumber()
  const positions: (Position & { instrument: string })[] = held.map((p) => {
    const estimate = byRef.get(p.instrument)
    return {
      // 叶行 ID 含分隔符 NUL，传入 data-row 前编码。联动只使用台账原始品种 ID。
      id: encodeURIComponent(p.id),
      instrument: p.instrument,
      symbol: instrumentCode(p.instrument),
      side: dec(p.qty).isPositive() ? 'long' : 'short',
      quantity: Math.abs(Number(p.qty)),
      entryPrice: numberOrMissing(p.avgPrice),
      markPrice: numberOrMissing(p.last),
      liquidationPrice: nullable(estimate?.liquidationPrice),
      unrealizedPnl: numberOrMissing(p.openPnl),
      margin: nullable(estimate?.initialMargin),
      leverage: estimate?.leverage ?? null,
      pricePrecision: p.pricePlaces ?? undefined,
    }
  })
  const orders: (Order & { instrument: string })[] = active.map((o) => ({
    id: o.id,
    instrument: o.instrument,
    symbol: instrumentCode(o.instrument),
    side: o.side,
    type: o.type === 'stop' || o.type === 'stop_limit' ? 'conditional' : o.type,
    price: nullable(o.price),
    triggerPrice: nullable(o.stopPrice),
    quantity: Number(o.qty),
    filled: Number(o.filledQty),
    status: o.state === 'partial' ? 'partial' : o.stopPrice !== null ? 'pending' : 'open',
    time: o.createdAt,
    pricePrecision: input.pricePlaces?.(o.instrument) ?? undefined,
  }))
  return {
    orders,
    positions,
    estimated: margin !== null,
    equity: {
      equity: numberOrMissing(venue?.equity ?? margin?.equity),
      available: numberOrMissing(venue?.available ?? margin?.available),
      usedMargin,
      unrealizedPnl: pnl,
      currency: account.currency,
    },
  }
}

export function accountFills(trades: readonly Trade[], accountId: string) {
  return trades
    .filter((trade) => trade.accountId === accountId && trade.kind === 'fill')
    .reverse()
    .map((trade) => ({
      id: trade.id,
      instrument: trade.instrument,
      time: trade.time,
      symbol: instrumentCode(trade.instrument),
      side: trade.side,
      price: trade.price,
      quantity: trade.qty,
      fees: feeText(trade.fees),
    }))
}
