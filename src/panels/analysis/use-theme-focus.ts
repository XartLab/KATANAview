// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay } from '@katanaview/market/rules'
import { useMemo } from 'react'
import { beijingDate } from '../../analysis/rps-card'
import { needsBoard, resolveTheme, themeChips, type ThemeDay, type ThemeFocus } from '../../analysis/theme-focus'
import { useBoardDataset, type BoardTable } from './use-board-dataset'

// 看板的题材条、筛行与股票栏共用的一份数（#3124）：看的那一天、那天的几张表、选中的题材对应哪些票。
// 换日期时几张表按新参数重取，没到齐是 loading，名单不沿用旧日期的（docs/architecture/ashare-board/rules.md 规则二）。

/** 哪几张池：先后就是查一只票今天怎么样时看的次序。 */
export const POOLS = ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const

export type BoardThemes = {
  /** 看的是哪一天（YYYY-MM-DD，北京日期）；还不知道是 null。 */
  day: string | null
  tables: ThemeDay & { today: BoardTable; previous: BoardTable; pools: readonly BoardTable[] }
  /** 前两步都没有这个名字时取的新浪成分表。 */
  board: BoardTable
  focus: ThemeFocus
  strip: ReturnType<typeof themeChips>
}

export function useThemeFocus(name: string, tradeDate: string, enabled: boolean): BoardThemes {
  const dated = useMemo((): Record<string, string> => (tradeDate ? { date: tradeDate } : {}), [tradeDate])
  const today = useBoardDataset('cn.limitUpReasons', enabled ? dated : null)
  // 没选交易日时，看的是数据自己说的那一天。
  const day = tradeDate || (today.status === 'ready' ? beijingDate(today.asOf) : null)
  const before = useMemo(() => (day ? { date: previousTradingDay(day, 'cn') } : null), [day])
  const previous = useBoardDataset('cn.limitUpReasons', enabled ? before : null)
  const up = useBoardDataset(POOLS[0], enabled ? dated : null)
  const broken = useBoardDataset(POOLS[1], enabled ? dated : null)
  const down = useBoardDataset(POOLS[2], enabled ? dated : null)
  const last = useBoardDataset(POOLS[3], enabled ? dated : null)
  const tables = useMemo(
    () => ({ today, previous, pools: [up, broken, down, last] }),
    [today, previous, up, broken, down, last],
  )
  const ask = useMemo(() => (needsBoard(name, tables) ? { board: name } : null), [name, tables])
  const board = useBoardDataset('cn.boardMembers', enabled ? ask : null)
  const focus = useMemo(() => resolveTheme(enabled ? name : '', tables, board), [enabled, name, tables, board])
  const strip = useMemo(() => themeChips(tables), [tables])
  return { day, tables, board, focus, strip }
}
