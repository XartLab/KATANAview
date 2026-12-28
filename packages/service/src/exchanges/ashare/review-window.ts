// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { settledAt } from './archive.ts'
import { beijingDate } from './periods.ts'

/**
 * 每日复盘三张逐日序列（cn.regime、cn.earnings、cn.shortTerm）的窗口末日：最近一个已收盘的交易日（今天要 15:05 之后才算）；
 * 给了 date 就截到它（晚于最近一个已收盘的交易日的当它；不是交易日的取它之前最近的交易日），这样页面换交易日时曲线跟着截。
 */
export function windowEnd(at: number, date?: string): string {
  const today = beijingDate(at)
  const latest = isTradingDay(today, 'cn') && at >= settledAt(today) ? today : previousTradingDay(today, 'cn')
  if (date === undefined || date >= latest) return latest
  return isTradingDay(date, 'cn') ? date : previousTradingDay(date, 'cn')
}
