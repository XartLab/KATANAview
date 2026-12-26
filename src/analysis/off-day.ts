// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { msg } from '@lingui/core/macro'
import type { Problem } from '../i18n/problem'
import { latestDataDay } from './board-clock'
import { beijingDate } from './rps-card'

// 看往日时，数是别的日子的就不画（#3124）：有的数据集没有日期参数（盘口异动、分时、人气榜……），给的总是最近一个交易日的。
// 判断只有这一处，query（functions.ts）取到表就过它；新加的格子不用自己记得写日期。

/** 表的 asOf 不是「描述哪一天」：看的是那天往后的安排、按日子收的公告，照自己的日期参数给，不按 asOf 判。 */
const OTHER_CLOCK: ReadonlySet<string> = new Set(['cn.events', 'cn.announcements'])

/** 选的是往日就给那天，没选、选的就是最近一天的是 null。 */
export const pastDay = (tradeDate: string, now: number): string | null =>
  tradeDate !== '' && tradeDate < latestDataDay(now) ? tradeDate : null

/**
 * 看板看的是 past 这个往日，表却是另一天的：写明只有哪天的；对得上、看的是最近一天是 null。只管 A 股的数据集。
 * 查询自己写了日期（「前一个交易日」的那张）就按它写的那天核。
 */
export function offDay(
  dataset: string,
  params: Readonly<Record<string, unknown>>,
  table: Pick<DatasetTable, 'asOf'>,
  past: string | null,
): Problem | null {
  if (past === null || !dataset.startsWith('cn.') || OTHER_CLOCK.has(dataset)) return null
  const day = typeof params.date === 'string' && params.date !== '' ? params.date : past
  const have = beijingDate(table.asOf)
  return have === day ? null : msg`只有 ${have} 的，没有 ${day} 的`
}

/** query 把对不上的表当「本来就没有」报出去：不算取坏了，格子照「这天没有」处理。 */
export class OffDayError extends Error {
  readonly problem: Problem
  readonly reason = { code: 'source_unsupported' as const }
  constructor(problem: Problem) {
    super('other day')
    this.problem = problem
  }
}
