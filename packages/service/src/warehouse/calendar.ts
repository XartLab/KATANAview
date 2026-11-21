// SPDX-License-Identifier: AGPL-3.0-only
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { isTradingDay } from '@katanaview/market/rules'

// 交易日历（缺口检测与「空应答能不能记覆盖」共用，不依赖仓库本身）。
export const DAY_NS = msToNs(86_400_000)

export type Calendar = 'cn' | '24x7'

const A_SHARE_VENUES = new Set(['XSHG', 'XSHE', 'BJSE'])
export const calendarOfInstrument = (instrument: string): Calendar =>
  A_SHARE_VENUES.has(instrument.slice(instrument.lastIndexOf('.') + 1)) ? 'cn' : '24x7'

export const floorDay = (ns: bigint) => (ns / DAY_NS) * DAY_NS

/** [from, to)（都对齐 UTC 日）里应该有数据的日子，每天一个起点（纳秒）。 */
export function expectedDays(calendar: Calendar, from: bigint, to: bigint): bigint[] {
  const days: bigint[] = []
  for (let day = floorDay(from); day < to; day += DAY_NS) {
    if (calendar === '24x7' || isTradingDay(new Date(Number(day / 1_000_000n)).toISOString().slice(0, 10), 'cn'))
      days.push(day)
  }
  return days
}

export type EmptyAnswer = 'confirmed-no-data' | 'source-returned-empty'

/**
 * 数据源对 [from, to) 回了 0 行，这一段能不能记成「已覆盖」（#1624 审查定）：
 * - 按交易日历这段本来就没有交易（A 股的周末、休市日）：'confirmed-no-data'，记成 0 行的覆盖；
 * - 日历说应该有、源却回了空：'source-returned-empty'，不记覆盖，缺口检测下次仍报这一段（上游一次临时的空应答不能永久当成「已存」）。
 *   停牌的品种以后由 status / definition 判定，现在一律按「不记覆盖、下次再试」处理。
 * 加密 7×24 每天都应该有数据，所以空应答永远不记覆盖。
 */
export function classifyEmpty(instrument: string, from: bigint, to: bigint): EmptyAnswer {
  return expectedDays(calendarOfInstrument(instrument), from, to).length === 0
    ? 'confirmed-no-data'
    : 'source-returned-empty'
}
