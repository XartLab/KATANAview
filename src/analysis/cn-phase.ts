// SPDX-License-Identifier: AGPL-3.0-only
import { nextTradingDay } from '@katanaview/market/cn-events'
import { isTradingDay, localClock } from '@katanaview/market/rules'

// A 股这一刻走到哪一段，只有这一处算。看板落哪页、日期旁边那句、「主线」的上午小结都从这里取。
// 依据沪深交易所交易规则：9:15–9:25 开盘集合竞价（9:20 起不能撤单）、9:30–11:30 与 13:00 起连续竞价、14:57–15:00 收盘集合竞价。

export type CnPhase =
  | 'off'
  | 'before'
  | 'auction'
  | 'locked'
  | 'priced'
  | 'morning'
  | 'noon'
  | 'afternoon'
  | 'closing'
  | 'closed'

const STEPS: readonly (readonly [from: string, phase: CnPhase])[] = [
  ['15:00', 'closed'],
  ['14:57', 'closing'],
  ['13:00', 'afternoon'],
  ['11:30', 'noon'],
  ['09:30', 'morning'],
  ['09:25', 'priced'],
  ['09:20', 'locked'],
  ['09:15', 'auction'],
  ['00:00', 'before'],
]
const MINUTE = 60_000
const ZONE = 'Asia/Shanghai'

export type CnMoment = {
  date: string
  phase: CnPhase
  /** 离下一段还有几分钟（不满一分钟算一分钟）；收盘后、休市日没有。 */
  left: number | null
  /** 收盘后、休市日：下一个交易日。 */
  next: string | null
}

export function cnMoment(now: number): CnMoment {
  const { date, clock } = localClock(now, ZONE)
  if (!isTradingDay(date, 'cn')) return { date, phase: 'off', left: null, next: nextTradingDay(date) }
  const at = STEPS.findIndex(([from]) => clock >= from)
  const phase = STEPS[at][1]
  if (at === 0) return { date, phase, left: null, next: nextTradingDay(date) }
  const until = Date.parse(`${date}T${STEPS[at - 1][0]}:00+08:00`)
  return { date, phase, left: Math.max(1, Math.ceil((until - now) / MINUTE)), next: null }
}

/** 这一刻该看哪一页：竞价出价前盘前，出价到收盘（含午休）是主线，之后盘后；休市日、看往日是盘后。 */
export function clockPageId(now: number, tradeDate: string): 'pre' | 'main' | 'after' {
  const { date, phase } = cnMoment(now)
  if (phase === 'off' || phase === 'closed' || (tradeDate !== '' && tradeDate < date)) return 'after'
  return phase === 'before' || phase === 'auction' || phase === 'locked' ? 'pre' : 'main'
}
