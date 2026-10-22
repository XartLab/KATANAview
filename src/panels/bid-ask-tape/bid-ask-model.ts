// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { formatIso } from '../../time/format'
import type { DisplayZone } from '../../time/zone'

// Bid/Ask Tape（ATAS，KB 2025-06-24 版，2026-10-08 读自 help.atas.net）的模型：按成交前的买一卖一切段。
// - 一行是一段买一卖一不变的时间（#35 决定 1，以 2025 年的 KB 为准）：同一个价差里的成交，按打在买一、价差内、卖一累加；
//   价差变了开新的一行；价差变了但没成交不出行（决定 2）。
// - 扫穿的：高于卖一的算进 Ask 列、低于买一的算进 Bid 列，再记下这一行有扫单，用「价差外」色标出（决定 3）。
// - Delta 是表里全部数据的累计：主动买 − 主动卖（价差内的也按主动方算，方向不明的不算），清空后从零开始。
//   ATAS 没写公式；我们的 Delta 一律按主动方算（跟市场深度、所有价格一样）。

/** 相对误差在这以内的当作 0。 */
const SAME = 1e-9

/** 最多留多少行（最新的在前）。 */
export const MAX_ROWS = 2000

export type SpreadRow = {
  /** 这一段第一笔成交的时间。 */
  time: number
  bid: number
  ask: number
  /** 打在买一（含低于买一的扫穿）的量：主动卖。 */
  bidSize: number
  /** 打在价差里的量。 */
  betweenSize: number
  /** 打在卖一（含高于卖一的扫穿）的量：主动买。 */
  askSize: number
  /** 这一段里有没有低于买一、高于卖一的成交。 */
  belowBid: boolean
  aboveAsk: boolean
  /** 到这一行为止（含）的累计 Delta。 */
  delta: number
}

/** rows 最新的在前；delta 是累计到最新一笔；unquoted 是分不了列（不带成交前的买一卖一，或盘口锁住、交叉）的成交笔数。 */
export type SpreadTape = { rows: SpreadRow[]; delta: number; unquoted: number }

export const emptyTape = (): SpreadTape => ({ rows: [], delta: 0, unquoted: 0 })

/** 按时间升序的成交并进表（原地改）。有进表的返回 true。 */
export function addTrades(tape: SpreadTape, trades: readonly Trade[]): boolean {
  let added = false
  for (const trade of trades) {
    const quote = trade.before
    // 没有成交前的买一卖一，或者买一不低于卖一（锁住、交叉的盘口），分不出打在哪一边。
    if (!quote || quote.bid >= quote.ask) {
      tape.unquoted += 1
      continue
    }
    let row = tape.rows[0]
    if (!row || row.bid !== quote.bid || row.ask !== quote.ask) {
      row = {
        time: trade.time,
        bid: quote.bid,
        ask: quote.ask,
        bidSize: 0,
        betweenSize: 0,
        askSize: 0,
        belowBid: false,
        aboveAsk: false,
        delta: tape.delta,
      }
      tape.rows.unshift(row)
      if (tape.rows.length > MAX_ROWS) tape.rows.pop()
    }
    if (trade.price >= quote.ask) {
      row.askSize += trade.amount
      if (trade.price > quote.ask) row.aboveAsk = true
    } else if (trade.price <= quote.bid) {
      row.bidSize += trade.amount
      if (trade.price < quote.bid) row.belowBid = true
    } else {
      row.betweenSize += trade.amount
    }
    if (trade.side !== 'unknown') {
      const before = tape.delta
      tape.delta += trade.side === 'buy' ? trade.amount : -trade.amount
      // 正好买卖相抵时别留浮点尾巴（不然写成 5.55e-17，颜色也会按正负走）。
      if (Math.abs(tape.delta) <= SAME * (Math.abs(before) + trade.amount)) tape.delta = 0
    }
    row.delta = tape.delta
    added = true
  }
  return added
}

/** 累加出来的数去掉浮点尾巴（0.30000000000000004 → 0.3）。 */
const clean = (value: number) => String(Number(value.toPrecision(12)))

/** 导出 CSV：列名照 ATAS，时间写 ISO 8601 带偏移（按显示时区，UTC 写 Z），最新的在前。换行用 CRLF（RFC 4180）。 */
export function spreadCsv(rows: readonly SpreadRow[], decimals: number, zone?: DisplayZone): string {
  const lines = ['Time,Bid,Ask,Delta,Bid Trades Size,Between Trades Size,Ask Trades Size']
  for (const row of rows) {
    lines.push(
      [
        formatIso(row.time, zone, true),
        row.bid.toFixed(decimals),
        row.ask.toFixed(decimals),
        clean(row.delta),
        clean(row.bidSize),
        clean(row.betweenSize),
        clean(row.askSize),
      ].join(','),
    )
  }
  return `${lines.join('\r\n')}\r\n`
}
