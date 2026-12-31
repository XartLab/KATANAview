// SPDX-License-Identifier: AGPL-3.0-only
import { arrivalBook, canon, dec, ZERO, type ArrivalBasis, type Dec } from '@katanaview/ledger'
import type { Bar } from '@katanaview/chart'
import { costSource, type TraceData } from '../ledger-tables/order-trace-view'
import type { TradeTableRow } from '../ledger-tables/ledger-view'
import { mergeByOrder } from '../ledger-tables/execution-tree'

// 「成交质量」页（照 Talos 的 TCA）：一张委托一行，实际费率、吃单占比、比下单那刻的中间价和比同一段的市场均价（VWAP）好还是差。
// 基点的正负照看盈亏的习惯：正数是我们占了便宜，负数是多付了；和成本页「滑点」的正负相反，所以列名写「比…」，不叫滑点。
// 算不出的留空：没记到达价、没有合约规格、币本位、手续费不是计价币、来源没写挂单还是吃单，都不猜。

/** VWAP 取成交首尾各往外几毫秒的一分钟 K 线：市价单一瞬间成交完，只看那一分钟等于跟自己比。 */
export const VWAP_PAD = 5 * 60_000
export const VWAP_FRAME = 'M1'
export const VWAP_BAR = 60_000

export type QualityRow = {
  id: string
  accountId: string
  account: string
  instrument: string
  places: TradeTableRow['places']
  side: 'buy' | 'sell'
  qty: string
  price: string
  /** 第一笔、最后一笔成交的时刻。 */
  start: number
  time: number
  quote: string | null
  /** 计价币的成交额；没有规格或币本位是 null。 */
  notional: string | null
  /** 计价币手续费，返佣为负；有别的币付的就是 null。 */
  fee: string | null
  /** 写明了吃单还是挂单的那部分成交额，和其中吃单的。 */
  known: string
  taker: string
  mid: string | null
  basis: ArrivalBasis | null
}

export function qualityRows(trades: readonly TradeTableRow[], data: TraceData): QualityRow[] {
  const orders = new Map(data.orders.map((order) => [order.id, order]))
  const raw = new Map(data.trades.map((trade) => [trade.id, trade]))
  return mergeByOrder(trades.filter((trade) => raw.get(trade.id)?.kind !== 'opening')).map(({ head, fills }) => {
    const spec = data.specs.get(head.instrument)
    const linear = spec && spec.kind !== 'inverse' ? spec : null
    const size = (fill: TradeTableRow) =>
      dec(fill.qty)
        .times(fill.price)
        .times(linear?.contractSize ?? '1')
    let notional = ZERO
    let known = ZERO
    let taker = ZERO
    for (const fill of fills) {
      const amount = size(fill)
      const liquidity = raw.get(fill.id)?.liquidity
      notional = notional.plus(amount)
      if (liquidity) known = known.plus(amount)
      if (liquidity === 'taker') taker = taker.plus(amount)
    }
    const order = head.orderId ? orders.get(head.orderId) : undefined
    const arrival =
      order && order.accountId === head.accountId && order.instrument === head.instrument && order.side === head.side
        ? costSource(order, orders, data)?.reference?.arrival
        : null
    const book = arrivalBook(arrival)
    const mid = book ? dec(book.bid).plus(book.ask).div(2) : null
    // 没记手续费和手续费是 0 是两回事
    const fees = fills.flatMap((fill) => fill.fees)
    const paid =
      linear && fills.every((fill) => fill.fees.length > 0) && fees.every((fee) => fee.currency === linear.quote)
    return {
      id: head.id,
      accountId: head.accountId,
      account: head.account,
      instrument: head.instrument,
      places: head.places,
      side: head.side,
      qty: head.qty,
      price: head.price,
      start: fills[0]!.time,
      time: head.time,
      quote: linear?.quote ?? null,
      notional: linear ? canon(notional) : null,
      fee: paid ? canon(fees.reduce((sum, fee) => sum.plus(fee.amount), ZERO)) : null,
      known: canon(known),
      taker: canon(taker),
      mid: mid?.gt(0) ? canon(mid) : null,
      basis: mid?.gt(0) ? book!.basis : null,
    }
  })
}

/** 一段一分钟 K 线的成交量加权均价（每根取高低收的平均）；没有量是 null。 */
export function vwapOf(bars: readonly Bar[]): string | null {
  let value = ZERO
  let volume = ZERO
  for (const bar of bars) {
    if (!(bar.volume > 0)) continue
    const size = String(bar.volume)
    volume = volume.plus(size)
    value = value.plus(dec(String(bar.high)).plus(String(bar.low)).plus(String(bar.close)).div(3).times(size))
  }
  return volume.isZero() ? null : canon(value.div(volume))
}

/** 成交价比基准好多少基点：正数是买得更低或卖得更高。 */
export function edgeBps(row: Pick<QualityRow, 'side' | 'price'>, bench: string | null | undefined): number | null {
  if (!bench) return null
  const base = dec(bench)
  if (!base.gt(0)) return null
  const move = dec(row.price).minus(base).div(base).times(10_000)
  return (row.side === 'buy' ? move.negated() : move).toNumber()
}

export type Weighted = { bps: number; covered: number } | null
export type QualityTotal = {
  quote: string
  orders: number
  notional: string
  feeBps: Weighted
  taker: { share: number; covered: number } | null
  mid: Weighted
  vwap: Weighted
}

/** 按计价币各一份合计，都按成交额加权；covered 是有几张委托算得出。 */
export function qualityTotals(
  rows: readonly QualityRow[],
  vwap: (row: QualityRow) => string | null | undefined,
): QualityTotal[] {
  const groups = new Map<string, QualityRow[]>()
  for (const row of rows)
    if (row.quote && row.notional) {
      const list = groups.get(row.quote)
      if (list) list.push(row)
      else groups.set(row.quote, [row])
    }
  const weigh = (list: readonly QualityRow[], bps: (row: QualityRow) => number | null): Weighted => {
    let sum = ZERO
    let base = ZERO
    let covered = 0
    for (const row of list) {
      const value = bps(row)
      if (value === null) continue
      sum = sum.plus(dec(row.notional!).times(String(value)))
      base = base.plus(row.notional!)
      covered++
    }
    return base.isZero() ? null : { bps: sum.div(base).toNumber(), covered }
  }
  const add = (list: readonly QualityRow[], key: 'known' | 'taker' | 'notional'): Dec =>
    list.reduce((sum, row) => sum.plus(row[key]!), ZERO)
  return [...groups]
    .map(([quote, list]) => {
      const known = add(list, 'known')
      return {
        quote,
        orders: list.length,
        notional: canon(add(list, 'notional')),
        feeBps: weigh(list, feeBps),
        taker: known.isZero()
          ? null
          : {
              share: add(list, 'taker').div(known).toNumber(),
              covered: list.filter((row) => !dec(row.known).isZero()).length,
            },
        mid: weigh(list, (row) => edgeBps(row, row.mid)),
        vwap: weigh(list, (row) => edgeBps(row, vwap(row))),
      }
    })
    .sort((a, b) => b.orders - a.orders || (a.quote < b.quote ? -1 : 1))
}

/** 实际费率（基点）：手续费 ÷ 成交额。 */
export const feeBps = (row: QualityRow): number | null =>
  row.fee === null || !row.notional || dec(row.notional).isZero()
    ? null
    : dec(row.fee).div(row.notional).times(10_000).toNumber()

/** 这张委托里吃单的占比；来源没写是 null。 */
export const takerShare = (row: QualityRow): number | null =>
  dec(row.known).isZero() ? null : dec(row.taker).div(row.known).toNumber()
