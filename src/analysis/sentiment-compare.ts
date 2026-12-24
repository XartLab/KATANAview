// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { previousTradingDay } from '@katanaview/market/rules'
import type { TableRow } from './table-rows'

// 情绪温度的今昨四项（#3115，复盘吧 Z02）：今列取 cn.sentiment 里分数那天那一行（与分数同源，盘中实时；每日汇总只到最近一个已收盘的交易日，
// 盘中没有今天），昨列取每日汇总 cn.dailyDigest 里「它前一个交易日」那一行。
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

/** 一张表：取到的行，或取不到的原因。 */
export type CompareSource = { rows: readonly TableRow[]; failure?: string }

/**
 * 今昨两列。今列是 cn.sentiment 里分数那一天那一行（分数就从它来，盘中跟着实时变）；昨列是每日汇总里按 A 股日历算的前一个交易日那一行。
 * 两张表的封板率单位都是「%」，query 都换成了小数，统一在 statsOf 里乘 100。认不出分数是哪一天时，昨列也写「—」。
 */
export function sentimentCompare(
  sentiment: CompareSource,
  digest: CompareSource,
): { today: CompareStats; yesterday: CompareStats } {
  const row = sentiment.rows.at(-1)
  const date = typeof row?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : null
  const today = sentiment.failure !== undefined ? missingAll(sentiment.failure) : statsOf(row, t`还没有当天的市场情绪`)
  if (date === null) return { today, yesterday: missingAll(sentiment.failure ?? t`还不知道情绪分是哪一天的`) }
  const before = previousTradingDay(date, CALENDAR)
  const yesterday =
    digest.failure !== undefined
      ? missingAll(digest.failure)
      : statsOf(
          digest.rows.find((item) => item.date === before),
          t`每日汇总里没有前一个交易日 ${before} 的存档`,
        )
  return { today, yesterday }
}
