// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import type { Board } from '../../analysis/board'
import { freshBoard } from '../../analysis/board-upgrade'
import { onClockPage } from '../../analysis/board-clock'
import { clockPageId, cnMoment } from '../../analysis/cn-phase'
import { now as clockNow } from '../../connections/clock'
import { useNow } from '../../ui/use-now'

/** 多久看一次钟（毫秒）：换页晚半分钟看不出来。 */
const TICK_MS = 30_000

/** 存着的看板：没改过的旧版面先换成新的（analysis/board-upgrade.ts），再翻到现在该看的一页（analysis/board-clock.ts）。工具条的换页与看板正文都从这里取，两边是同一页。 */
export function useClockBoard(board: Board | null, tradeDate: unknown): Board | null {
  const now = useNow(TICK_MS, clockNow)
  const day = typeof tradeDate === 'string' ? tradeDate : ''
  // 每半分钟走一格，页没变就不换对象：格子不跟着重画。
  const page = `${cnMoment(now).date} ${clockPageId(now, day)}`
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => board && onClockPage(freshBoard(board), now, day), [board, page, day])
}
