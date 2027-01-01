// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { ExecutionGateway } from '@katanaview/execution'
import {
  canon,
  dec,
  D,
  ZERO,
  pairFills,
  unrealizedPnl,
  type InstrumentInput,
  type PairResult,
} from '@katanaview/ledger'
import type { PaperStrategy } from '@katanaview/market/wire/trading'
import type { PineStrategy } from '@katanaview/pine-wasm'

type Request = Parameters<ExecutionGateway['place']>[0]
export type Action = { client: string; request: Request; reduce: boolean } | { client: string; cancel: string }
export type Book = ReturnType<ExecutionGateway['engineBook']>

/** 以日初权益为基准，隔夜仓只计今天的价差。成交和费用只取这条实例的台账。 */
export function exposure(book: Book, input: InstrumentInput, price: string | null) {
  const spec = {
    ...input,
    tickSize: input.tickSize ?? '0',
    contractSize: input.contractSize ?? '1',
    allowShort: input.allowShort ?? input.kind !== 'spot',
  }
  const fills = book.flatMap((item) => item.fills).sort((a, b) => a.time - b.time || a.seq - b.seq)
  const { position, realizedPnl, fees } = pairFills(fills, spec)
  const mark = unrealizedPnl(position, spec, price)
  let pnl = dec(mark?.amount ?? '0')
  for (const money of realizedPnl) pnl = pnl.plus(money.amount)
  for (const fee of fees) {
    if (fee.currency === spec.base && fee.currency !== spec.quote && price)
      pnl = pnl.minus(dec(fee.amount).times(price))
    else pnl = pnl.minus(fee.amount)
  }
  return { position, pnl }
}

export function actions(
  id: string,
  input: PaperStrategy,
  close: number,
  result: PineStrategy,
  book: Book,
  held: PairResult['position'],
) {
  const { account, instrument, quantity, tick } = input
  const out: Action[] = []
  const net = dec(held.qty)
  // 台账的 clientId 最长 64 字符。保留单号摘要以便跨收盘定位同名挂单和入场批次。
  const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
  const family = (key: string) => digest(key).slice(0, 20)
  const client = (key: string, action: string) => `${family(key)}.${digest(JSON.stringify([id, close, key, action]))}`
  const fresh = result.intents ?? []
  const pending = result.pending ?? []
  for (const { order } of book) {
    if (!order.clientId || (order.state !== 'working' && order.state !== 'partial') || order.type === 'market') continue
    const key = order.clientId.split('.')[0]
    if (fresh.some((item) => family(item.id) === key) || !pending.some((item) => family(item.id) === key))
      out.push({ client: client(key, `cancel:${order.id}`), cancel: order.id })
  }
  for (const item of fresh) {
    const entry = item.kind === 'entry'
    const forbidden = entry && result.allowed_long != null && result.allowed_long !== item.long
    const reduce = forbidden || (item.kind !== 'order' && !entry)
    const buy = reduce ? net.lt(0) : item.long === true
    const reverse = !net.isZero() && buy !== net.gt(0)
    if (reduce && (net.isZero() || (forbidden && item.long !== buy))) continue
    if (entry && !reduce && !reverse && net.abs().gte(new D(quantity).times(result.pyramiding ?? 1))) continue
    let qty = reduce ? net.abs() : new D(quantity)
    if (reduce && item.from) {
      const prefix = `${family(item.from)}.`
      const own = new Set(
        book
          .filter(({ order }) => order.clientId?.startsWith(prefix))
          .flatMap((row) => row.fills.map((fill) => fill.id)),
      )
      qty = held.lots.reduce((total, lot) => (own.has(lot.id) ? total.plus(lot.qty) : total), ZERO)
      if (qty.isZero()) continue
    }
    if (reduce && item.percent != null) qty = qty.times(item.percent).div(100)
    if (entry && reverse && !reduce) qty = qty.plus(net.abs())
    const distance = (ticks: number) =>
      dec(held.avgPrice ?? '0')
        .plus(new D(tick).times(ticks).times(buy ? -1 : 1))
        .toNumber()
    const limit = item.limit ?? (item.profit == null ? undefined : distance(item.profit))
    const stop = item.stop ?? (item.loss == null ? undefined : distance(-item.loss))
    const side = buy ? 'buy' : 'sell'
    const reason = `${input.name} · ${new Date(close).toISOString()} · ${item.kind} ${item.id} ${item.comment ?? ''}`
      .trim()
      .slice(0, 400)
    function submit(price?: number, trigger?: number) {
      const type = price == null ? (trigger == null ? 'market' : 'stop') : trigger == null ? 'limit' : 'stop_limit'
      out.push({
        client: client(item.id, `${item.kind}:${side}:${type}`),
        reduce,
        request: {
          account,
          instrument,
          side,
          type,
          qty: canon(qty),
          comment: reason,
          ...(price == null ? {} : { price: String(price) }),
          ...(trigger == null ? {} : { stopPrice: String(trigger) }),
        },
      })
    }
    if (item.kind === 'exit' && limit != null && stop != null) {
      submit(undefined, stop)
      submit(limit)
    } else submit(limit, stop)
  }
  return out
}
