// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock, previousTradingDay } from '@katanaview/market/rules'
import { syncPages, type Board } from './board'

// 「盘前盘中盘后」没有手动换过页时，按北京时间落在对应的一页（#3124）；手动换过（pagePicked）就停在人选的那页。
// 当前页是算出来的，不存：存着的 page 只在手动换过之后才算数。

/** 连续竞价开始与收盘（北京时间）。依据：沪深交易所交易规则，9:30 开始连续竞价、15:00 收盘。 */
const OPEN = '09:30'
const CLOSE = '15:00'

/** 不选交易日时看的是哪天：交易日 09:25（集合竞价出价）起是今天，之前和休市日是上一个交易日。跟服务的 tradeDate（pools.ts）同一个口径。 */
export function latestDataDay(now: number): string {
  const { date, clock } = localClock(now, 'Asia/Shanghai')
  return isTradingDay(date, 'cn') && clock >= '09:25' ? date : previousTradingDay(date, 'cn')
}

/** 这一刻该看哪一页：开盘前盘前，到收盘是盘中（含午休），之后盘后；休市日、看往日是盘后。 */
export function clockPageId(now: number, tradeDate: string): 'pre' | 'live' | 'after' {
  const { date, clock } = localClock(now, 'Asia/Shanghai')
  if (!isTradingDay(date, 'cn') || (tradeDate !== '' && tradeDate < date)) return 'after'
  return clock < OPEN ? 'pre' : clock < CLOSE ? 'live' : 'after'
}

/** 没手动换过页的看板翻到这一刻该看的一页；手动换过的、没有这几页的原样返回。 */
export function onClockPage(board: Board, now: number, tradeDate: string): Board {
  if (!board.pages || board.pagePicked) return board
  const id = clockPageId(now, tradeDate)
  const page = board.pages.findIndex((item) => item.id === id)
  if (page < 0 || page === (board.page ?? 0)) return board
  const { pages } = syncPages(board)
  return { ...board, pages, page, tiles: pages![page].tiles }
}
