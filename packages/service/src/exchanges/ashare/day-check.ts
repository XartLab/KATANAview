// SPDX-License-Identifier: AGPL-3.0-only
// 盘后包进湖前的检查（#2499）：过不了就不写，原因交给状态，按重试间隔再取。日期不用在这里查：parsePackage 只认文件名带那天日期的 {sh|sz|bj}YYMMDD，对不上就抛。
// 昨收跟前一交易日收盘不等是除权或停牌，不查。

import type { Message } from '@katanaview/market/wire/message'
import type { DayRow } from './day-bars.ts'

/**
 * 股票数比临近一天少过这个比例就当残包。出处：2026-12-30 从通达信官网取 2025-12-01 至 2026-12-29 全部 263 个盘后包量的（每天 5442–5583 只股票），
 * 相邻交易日最大变化 0.36%（2026-04-28 5500 → 04-29 5480），隔 20 天最大 0.60%（2026-04-29 5480 → 06-01 5513）。
 */
export const ROW_DROP_LIMIT = 0.02
/** 开高低收对不上的票不超过这么多只就只略掉它们：一只坏票不该让全市场停在前一天。 */
export const BAD_ROWS_MAX = 5
/** 「临近」最多隔几个交易日。 */
export const NEIGHBOR_DAYS = 20

export type Neighbor = { date: string; rows: number }

/** 停牌股在盘后包里的样子：开高低和量额都是 0，收 = 昨收（上面那 263 个包里每天最多 27 只，全是这个样子）。 */
function pricesAgree([, , open, high, low, close, , volume, amount]: DayRow): boolean {
  if (!(close > 0 && Number.isFinite(close))) return false
  if (open === 0 && high === 0 && low === 0) return volume === 0 && amount === 0
  return low > 0 && Number.isFinite(high) && low <= Math.min(open, close) && high >= Math.max(open, close)
}

export type Checked = { problem: Message } | { problem: null; rows: DayRow[]; dropped: string[] }

/** 没过返回原因；过了返回要写的行和略掉的代码。neighbor 是湖里临近的一天，没有就不比股票数。 */
export function checkDay(date: string, rows: readonly DayRow[], neighbor: Neighbor | null): Checked {
  const fail = (problem: Message): Checked => ({ problem })
  if (rows.length === 0)
    return fail(
      /*i18n*/ {
        id: 'service.ashare.history.check.empty',
        message: '{date} 的数据没过检查：一只股票都没有',
        values: { date },
      },
    )
  const seen = new Set<string>()
  for (const [symbol] of rows) {
    if (seen.has(symbol))
      return fail(
        /*i18n*/ {
          id: 'service.ashare.history.check.duplicate',
          message: '{date} 的数据没过检查：代码 {symbol} 重复',
          values: { date, symbol },
        },
      )
    seen.add(symbol)
  }
  const bad = rows.filter((row) => !pricesAgree(row))
  if (bad.length > BAD_ROWS_MAX || bad.length === rows.length)
    return fail(
      /*i18n*/ {
        id: 'service.ashare.history.check.prices',
        message: '{date} 的数据没过检查：{count} 只的开高低收对不上（如 {symbol}）',
        values: { date, count: bad.length, symbol: bad[0]![0] },
      },
    )
  if (neighbor && rows.length < neighbor.rows * (1 - ROW_DROP_LIMIT))
    return fail(
      /*i18n*/ {
        id: 'service.ashare.history.check.rows',
        message: '{date} 的数据没过检查：只有 {rows} 只股票，{other} 有 {expected} 只',
        values: { date, rows: rows.length, other: neighbor.date, expected: neighbor.rows },
      },
    )
  return { problem: null, rows: rows.filter(pricesAgree), dropped: bad.map(([symbol]) => symbol) }
}
