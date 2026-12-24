// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { previousTradingDay } from '@katanaview/market/rules'
import type { TableRow } from './table-rows'

// 情绪温度的今昨四项（#3115，复盘吧 Z02）：取每日汇总 cn.dailyDigest 里「分数那天」与「它前一个交易日」两行。
// 按日期认行，不按位置：存档缺了前一天时，表里倒数第二行可能是更早的一天，拿它当「昨日」就是凑数。
// 哪一列认不到行、或那一项是空，写「—」并带原因（件悬停时写）；query 已把封板率换成小数，件上乘 100。

/** 一格：数，或取不到（带原因）。 */
export type CompareCell = number | { value: null; reason: string }
export type CompareStats = { limitUp: CompareCell; limitDown: CompareCell; sealRate: CompareCell; broken: CompareCell }

const KEYS = ['limitUp', 'limitDown', 'sealRate', 'broken'] as const

/** A 股的休市日历（market 包 rules.ts 的 TRADING_CALENDARS 键）。 */
const CALENDAR = 'cn'

const missingAll = (reason: string): CompareStats =>
  Object.fromEntries(KEYS.map((key) => [key, { value: null, reason }])) as CompareStats

function statsOf(row: TableRow | undefined, absent: string): CompareStats {
  if (!row) return missingAll(absent)
  const why = typeof row.missing === 'string' && row.missing !== '' ? row.missing : t`那天的存档里没有这一项`
  return Object.fromEntries(
    KEYS.map((key) => {
      const value = row[key]
      const cell: CompareCell =
        typeof value === 'number' && Number.isFinite(value)
          ? key === 'sealRate'
            ? value * 100
            : value
          : { value: null, reason: why }
      return [key, cell]
    }),
  ) as CompareStats
}

/**
 * 今昨两列。date 是分数那天（cn.sentiment 那一行的 date）；认不出日子时两列都写「—」。
 * failure 是每日汇总取不到的原因（取到了不给）。
 */
export function sentimentCompare(
  rows: readonly TableRow[],
  date: string | null,
  failure?: string,
): { today: CompareStats; yesterday: CompareStats } {
  if (failure !== undefined) return { today: missingAll(failure), yesterday: missingAll(failure) }
  if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const reason = t`还不知道情绪分是哪一天的`
    return { today: missingAll(reason), yesterday: missingAll(reason) }
  }
  const before = previousTradingDay(date, CALENDAR)
  const find = (day: string) => rows.find((row) => row.date === day)
  return {
    today: statsOf(find(date), t`每日汇总里还没有 ${date} 这一行（收盘存档后才有）`),
    yesterday: statsOf(find(before), t`每日汇总里没有前一个交易日 ${before} 的存档`),
  }
}
