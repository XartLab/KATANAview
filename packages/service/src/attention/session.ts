// SPDX-License-Identifier: AGPL-3.0-only
// 交易时段（情境的另一半，决策记录 0057 第 1 节）：有 A 股连接时按市场包的交易时段（rules.ts 的 sessionOf，出处在 rules-cn.ts）判断，
// 否则取 intraday（加密货币一直在交易）。时段对应起步口径，待定（#2209）：
// 开盘集合竞价 → open，连续竞价 → intraday，收盘集合竞价 → close，午休、盘后、休市 → closed；pre 这一版不产出（A 股没有「盘前」时段）。
import type { Session } from '@katanaview/attention'
import { sessionOf, type Instrument, type SessionPhase } from '@katanaview/market'

/** A 股的交易所（沪、深、北），按这个次序取第一个在连的来查时段；三家的连续竞价、集合竞价时段相同。 */
const A_SHARE_VENUES = ['XSHG', 'XSHE', 'BJSE'] as const

const SESSION_OF_PHASE: Readonly<Record<SessionPhase, Session>> = {
  open_auction: 'open',
  continuous: 'intraday',
  break: 'closed',
  close_auction: 'close',
  after_hours: 'closed',
  closed: 'closed',
}

/** sessionOf 只读场所，但它的参数是完整的品种：造一个只有场所有意义的。 */
const probe = (venue: string): Instrument => ({
  ref: `PROBE.${venue}`,
  code: 'PROBE',
  symbol: 'PROBE',
  venue,
  category: 'stocks',
  product: 'spot',
  base: 'PROBE',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
})

export function sessionOfVenues(venues: Iterable<string>, now: number): Session {
  const present = new Set([...venues].map((venue) => venue.toUpperCase()))
  const venue = A_SHARE_VENUES.find((item) => present.has(item))
  if (!venue) return 'intraday'
  const span = sessionOf(probe(venue), now)
  return span ? SESSION_OF_PHASE[span.phase] : 'intraday'
}
