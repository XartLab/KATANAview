// SPDX-License-Identifier: AGPL-3.0-only
import { tradesRoundTheClock, type Instrument } from './instruments'
import { sessionOf, type SessionPhase } from './rules'

// 市场状态（#700）：图例行上的开盘 / 集合竞价 / 午休 / 盘后 / 休市（界面上的字由应用按状态 id 翻译，市场包不带文案）。照 TradingView 状态行的市场状态（库文档 Legend 页：
// 状态行显示品种开收盘的状态，https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend ，2026-10-26 按对齐表 6.88 的转述，原页待核对）。
// 时刻按交易所日历与时段算（#193：交易所日历与显示时区分开）：时段与休市日历一律问 rules.ts 的 sessionOf（A 股的时段出处见 rules-cn.ts，
// 深交所《交易规则（2026年修订）》2.3.2、3.3.1：09:15–09:25 开盘集合竞价、09:30–11:30 与 13:00–14:57 连续竞价、14:57–15:00 收盘集合竞价），
// 这里不另写一套；7×24 的品种（加密货币、模拟市场）一直开盘。交易所没有规则、又不是 7×24 的品种不知道开没开，是 null，调用方不写，不猜。

/** open 连续竞价（开盘中），auction 集合竞价（开盘、收盘），break 午休，post 盘后固定价格交易，closed 休市（非交易日、盘前、收盘后）。 */
export type MarketStatus = 'open' | 'auction' | 'break' | 'post' | 'closed'

const PHASE_STATUS: Readonly<Record<SessionPhase, MarketStatus>> = {
  open_auction: 'auction',
  continuous: 'open',
  break: 'break',
  close_auction: 'auction',
  after_hours: 'post',
  closed: 'closed',
}

/** 这个品种在 time（毫秒时间戳）这一刻的市场状态；不知道时是 null。 */
export function marketStatusOf(instrument: Instrument, time: number): MarketStatus | null {
  if (tradesRoundTheClock(instrument)) return 'open'
  const span = sessionOf(instrument, time)
  return span ? PHASE_STATUS[span.phase] : null
}
