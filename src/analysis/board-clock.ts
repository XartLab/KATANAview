// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock, previousTradingDay } from '@katanaview/market/rules'
import { syncPages, type Board } from './board'
import { clockPageId, cnMoment } from './cn-phase'

// 「盘前盘中盘后」按北京时间落在对应的一页（#3124）。手动换过的停在人选的那页，只管当天；点回此刻该看的那页，又接着跟钟走。
// 当前页是算出来的，不存：存着的 page 只在手动换过的那天算数。

/** 不选交易日时看的是哪天：交易日 09:25（集合竞价出价）起是今天，之前和休市日是上一个交易日。跟服务的 tradeDate（pools.ts）同一个口径。 */
export function latestDataDay(now: number): string {
  const { date, clock } = localClock(now, 'Asia/Shanghai')
  return isTradingDay(date, 'cn') && clock >= '09:25' ? date : previousTradingDay(date, 'cn')
}

/** 看板翻到这一刻该看的一页；今天手动换过的、没有这几页的原样返回。 */
export function onClockPage(board: Board, now: number, tradeDate: string): Board {
  if (!board.pages || board.pagePicked === cnMoment(now).date) return board
  const id = clockPageId(now, tradeDate)
  const page = board.pages.findIndex((item) => item.id === id)
  if (page < 0 || page === (board.page ?? 0)) return board
  const { pages } = syncPages(board)
  return { ...board, pages, page, tiles: pages![page].tiles }
}
