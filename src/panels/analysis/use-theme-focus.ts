// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay } from '@katanaview/market/rules'
import { t } from '@lingui/core/macro'
import { useMemo } from 'react'
import { beijingDate } from '../../analysis/rps-card'
import { needsBoard, resolveTheme, themeChips, type ThemeFocus } from '../../analysis/theme-focus'
import { useBoardDataset, type BoardTable } from './use-board-dataset'

// 看板的题材条、每一格的变暗与股票栏共用的一份数（#3124）：看的那一天、那天的几张表、选中的题材对应哪些票。
// 换日期时几张表按新参数重取，没到齐是 loading，名单不沿用旧日期的（docs/architecture/ashare-board/rules.md 规则二）。

/** 哪几张池：先后就是查一只票今天怎么样时看的次序。 */
export const POOLS = ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const

export type BoardThemes = {
  /** 看的是哪一天（YYYY-MM-DD，北京日期）；还不知道是 null。 */
  day: string | null
  tables: {
    day?: string | null
    today: BoardTable
    previous: BoardTable
    pools: readonly BoardTable[]
    boards: readonly BoardTable[]
  }
  /** 腾讯同名板块现在的成分（涨跌幅换成百分数，跟别的表一样）；没有同名的是 failed 加 absent。 */
  tencent: BoardTable
  /** 别处都没有这个名字时取的新浪成分表。 */
  board: BoardTable
  focus: ThemeFocus
  strip: ReturnType<typeof themeChips>
}

/** 板块行情只认看的那一天的：盘前上游还停在上一个交易日，拿来配今天的题材就错了一天。absent：不是没取到，是还没有。 */
const NOT_YET: BoardTable = { status: 'failed', reason: '', absent: true }
/** 换成腾讯之前（#3124）存下的日子是东方财富的板块：同名的也不是同一批票，不拿来写「腾讯同名板块」。 */
const REPLACED = 'eastmoney'
export function onDay(table: BoardTable, day: string | null): BoardTable {
  if (table.status !== 'ready') return table
  if (beijingDate(table.asOf) !== day) return NOT_YET
  if (table.provider !== REPLACED) return table
  return { status: 'failed', reason: t`那天存的是东方财富的板块，跟腾讯的对不上，没有用` }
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
  const concepts = useBoardDataset(
    'cn.boards',
    useMemo(() => (enabled ? { ...dated, type: 'concept' } : null), [enabled, dated]),
  )
  const industries = useBoardDataset(
    'cn.boards',
    useMemo(() => (enabled ? { ...dated, type: 'industry' } : null), [enabled, dated]),
  )
  const tables = useMemo(
    () => ({
      day,
      today,
      previous,
      pools: [up, broken, down, last],
      boards: [onDay(concepts, day), onDay(industries, day)],
    }),
    [today, previous, up, broken, down, last, concepts, industries, day],
  )
  const named = useMemo(() => (name ? { ...dated, board: name } : null), [name, dated])
  const listed = useBoardDataset('cn.themeMembers', enabled ? named : null)
  const tencent = useMemo(
    (): BoardTable =>
      listed.status === 'ready'
        ? {
            ...listed,
            rows: listed.rows.map((row) => ({
              ...row,
              changePercent: typeof row.change === 'number' ? row.change * 100 : null,
            })),
          }
        : listed,
    [listed],
  )
  const ask = useMemo(() => (needsBoard(name, tables, tencent) ? { board: name } : null), [name, tables, tencent])
  const board = useBoardDataset('cn.boardMembers', enabled ? ask : null)
  const focus = useMemo(
    () => resolveTheme(enabled ? name : '', tables, tencent, board),
    [enabled, name, tables, tencent, board],
  )
  const strip = useMemo(() => themeChips(tables), [tables])
  return { day, tables, tencent, board, focus, strip }
}
