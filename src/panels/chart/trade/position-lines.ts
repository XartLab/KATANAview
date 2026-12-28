// SPDX-License-Identifier: AGPL-3.0-only
import { exitPnl } from '@katana-ui/react/blocks'
import {
  dec,
  paperRatesFor,
  parseDec,
  positionOpenPnl,
  valuePosition,
  type Account,
  type InstrumentSpec,
  type Money,
  type Order,
  type PositionRow,
  type Valuation,
} from '@katanaview/ledger'
import { isPositionLineAccount } from '../../kit/order/position-accounts'
import { NO_PNL, pnlText, type PnlText, type PnlUnit } from './position-pnl'
import type { PositionInput } from './trade-overlay'

// 图上画哪个账户的持仓、盈亏怎么写（#349）。
// 回放交易中（回放跟着这张图）只画回放账户的持仓：它的现价是回放到的那一刻的价，别的账户的现价是实时的，两边混着画对不上。
// 平时画手工 / 导入这类账户的持仓（只读，只显示、不能在图上改），现价用实时价；回放账户的持仓是回放时刻的，不在平时的图上画。
// 同一品种好几个账户都有持仓时，指定了就画它。自动优先当前模拟交易所账户，未选时才取建账最早的那个。

export function readOnlyRows(
  accounts: readonly Account[],
  positions: readonly PositionRow[],
  instrument: string,
  setting: string,
  simulation: string | null = null,
): PositionRow[] {
  const held = positions.filter((row) => row.instrument === instrument && !dec(row.qty).isZero())
  const candidates = accounts
    .filter(isPositionLineAccount)
    .filter((account) => held.some((row) => row.accountId === account.id))
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
  const id = setting === 'auto' ? simulation : setting
  const chosen = id === null ? candidates[0] : candidates.find((account) => account.id === id)
  return chosen ? held.filter((row) => row.accountId === chosen.id) : []
}

/** 一行持仓在某个价上的盈亏文字（金额由台账按合约乘数、反向合约算；跳数、百分比只看价差）。 */
export function pnlAt(
  unit: PnlUnit,
  row: PositionRow,
  spec: InstrumentSpec | undefined,
  price: string | null,
  remaining?: string,
): PnlText {
  if (price === null) return NO_PNL
  let money = positionOpenPnl(row, spec, new Map([[row.instrument, price]]))
  if (remaining !== undefined) {
    const held = dec(row.qty).abs()
    const qty = dec(remaining)
    if (!qty.gt(0) || qty.gt(held)) return NO_PNL
    // 估算各档相对于当前仓位的浮盈份额。先按台账逐批计价（含反向合约），再按剩余量占比分摊，最后才取整。
    if (money) money = { ...money, amount: dec(money.amount).times(qty).div(held).toFixed() }
  }
  return pnlOf(unit, row, spec, price, money)
}

const pnlOf = (
  unit: PnlUnit,
  row: PositionRow,
  spec: InstrumentSpec | undefined,
  price: string | null,
  money: Money | null,
): PnlText =>
  pnlText(unit, {
    qty: row.qty,
    avgPrice: row.avgPrice,
    price,
    money,
    tick: spec && dec(spec.tickSize).gt(0) ? spec.tickSize : null,
  })

/** 保护线与分档保护框的金额口径一致：本机加密模拟盘用均价和剩余量，扣开、平两次佣金，金额保留两位。 */
export function protectionPnlAt(
  unit: PnlUnit,
  row: PositionRow,
  spec: InstrumentSpec | undefined,
  price: number,
  account: Account | undefined,
  remaining?: string,
): PnlText {
  if (unit !== 'money' || account?.source !== 'paper' || account.paper?.market !== 'crypto')
    return pnlAt(unit, row, spec, String(price), remaining)
  if (account.id !== row.accountId || !spec || (spec.kind !== 'spot' && spec.kind !== 'linear')) return NO_PNL
  const held = dec(row.qty)
  const qty = remaining === undefined ? held.abs() : parseDec(remaining)
  // 开、平两次都按吃单费率估，不少算（止盈限价成交时按挂单收，实际只会更省）
  const rate = parseDec(paperRatesFor(account.paper, spec.kind, 'taker').commissionRate)
  if (!qty?.gt(0) || qty.gt(held.abs()) || !rate || !(price > 0) || !row.avgPrice || !dec(row.avgPrice).gt(0))
    return NO_PNL
  const amount = exitPnl(
    held.gt(0) ? 'buy' : 'sell',
    Number(row.avgPrice),
    price,
    qty.toNumber(),
    { contractValue: Number(spec.contractSize), lotSize: Number(spec.qtyStep) },
    { open: rate.toNumber(), close: rate.toNumber() },
  )
  if (!Number.isFinite(amount)) return NO_PNL
  return {
    text: `${amount > 0 ? '+' : ''}${amount.toFixed(2)} ${spec.quote}`,
    tone: amount > 0 ? 'up' : amount < 0 ? 'down' : null,
  }
}

/**
 * 挂单上的一条止盈止损腿成交在 price 上的盈亏：把入场单当成已在入场价（限价，止损单是触发价）成交了全部数量的一笔仓位来算，
 * 跟持仓上的止盈止损同一套写法（金额、跳数、百分比）。
 */
export function entryPnlAt(
  unit: PnlUnit,
  entry: Pick<Order, 'accountId' | 'instrument' | 'side' | 'qty' | 'price' | 'stopPrice'>,
  spec: InstrumentSpec | undefined,
  price: number,
  account?: Account,
): PnlText {
  const at = entry.price ?? entry.stopPrice
  if (at === null) return NO_PNL
  const direction = entry.side === 'buy' ? 'long' : 'short'
  return protectionPnlAt(
    unit,
    {
      accountId: entry.accountId,
      instrument: entry.instrument,
      leg: 'net',
      qty: entry.side === 'buy' ? entry.qty : `-${entry.qty}`,
      avgPrice: at,
      lots: [{ id: 'entry', direction, qty: entry.qty, price: at, time: 0 }],
      realizedPnl: [],
      fees: [],
    },
    spec,
    price,
    account,
  )
}

/** 持仓线的输入：回放账户的是 POSITION_LINE；只读的各自一个 id（对冲账户两条腿各一条）。 */
export const readOnlyLineId = (row: PositionRow) =>
  `trade:ro:${row.accountId}:${row.leg}${row.mode ? `:${row.mode}` : ''}`

export function positionInput(
  row: PositionRow,
  unit: PnlUnit,
  spec: InstrumentSpec | undefined,
  last: string | null,
  /** 服务算好的价与浮动盈亏；这个账户没有快照是 undefined，按 last 算。 */
  known?: Valuation,
): PositionInput {
  const { mark, unrealized } = valuePosition(row, spec, known, last)
  const pnl = pnlOf(unit, row, spec, mark, unrealized)
  // 价停住了：数留着，不上涨跌色
  return { qty: row.qty, avgPrice: row.avgPrice, pnl: known?.priceStoppedAt != null ? { ...pnl, tone: null } : pnl }
}
