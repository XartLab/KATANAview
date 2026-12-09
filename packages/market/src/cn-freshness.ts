// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock, previousTradingDay } from './rules'
import { SH_SZ_RULES } from './rules-cn'

// A 股数据落后几个交易日（#2773，TSP H07）：纯函数，不带 Node 与 DOM（以后搬 Rust 照 cn-freshness.vectors.json 对数）。
// 口径参考 TSP backend/app/custom/assistant/tools.py:1013 的 _biz_days_behind（shy3130/tick-stock-panel，读取提交 ef7a9c9，MIT），
// 按本仓库架构重写，口径有两处不同（对照见 PR #2773 的说明，样例在 vectors 里）：
// 1. TSP 只排周末（它自己注释「节假日会高估」）；这里按 rules-cn.ts 的休市日历排，国庆、春节不算落后。
// 2. TSP 把「今天」整天算作应有的一天（周五的数在下周一早上算落后 1 天）；这里只算已经收盘的交易日：
//    今天没收盘（或不是交易日），应有的最新一天是上一个交易日，所以周五的数在周一早上是 0。
// 日历外的年份 isTradingDay 按周一至周五算（不知道节假日，会高估），同 rules.ts。

/** A 股收盘时刻（北京时间）：沪深时段表里收盘集合竞价的结束（rules-cn.ts，深交所交易规则 3.3.1）。北交所同。 */
const CN_CLOSE = SH_SZ_RULES.sessions.find((span) => span.phase === 'close_auction')?.to ?? '15:00'
const CN_ZONE = SH_SZ_RULES.timeZone
const CN_CALENDAR = SH_SZ_RULES.calendar

/** 到 now 这一刻为止，最近一个已经收盘的 A 股交易日（北京时间的 'YYYY-MM-DD'）。 */
export function latestClosedCnTradingDay(now: number): string {
  const { date, clock } = localClock(now, CN_ZONE)
  return isTradingDay(date, CN_CALENDAR) && clock >= CN_CLOSE ? date : previousTradingDay(date, CN_CALENDAR)
}

/**
 * 描述 asOf 那一刻的数据，到 now 落后几个 A 股交易日：asOf 所在的北京日期之后、到最近一个已收盘的交易日（含）之间有几个交易日。
 * 数据比应有的还新（盘中的快照、时钟差）是 0，不出负数。
 */
export function cnTradingDaysBehind(asOf: number, now: number): number {
  const from = localClock(asOf, CN_ZONE).date
  const to = latestClosedCnTradingDay(now)
  let count = 0
  // to 与 previousTradingDay 给的都是交易日，逐个往前数到 from 为止。
  for (let day = to; day > from; day = previousTradingDay(day, CN_CALENDAR)) count += 1
  return count
}
