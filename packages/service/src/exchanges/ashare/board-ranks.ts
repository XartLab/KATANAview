// SPDX-License-Identifier: AGPL-3.0-only
// 板块涨跌榜的分钟记录（#2430 审查，板块异动 cn.boardChanges 用，见 board-changes.ts）：
// 板块异动只聚合「进过涨跌榜前 BOARD_TOP」的板块（新浪的成分要一个板块一个板块地取，限频，全部几百个取不起）。
// 如果收盘时再按收盘那一刻的榜选板块，早盘领涨、后来回落出榜的板块，它早盘的异动就从时间线上消失，存进存档的也是缺了的版本（#2423 要的是完整回看）。
// 所以聚合用「这一天任一记过的分钟进过涨幅前 BOARD_TOP 或跌幅前 BOARD_TOP 的板块」的并集。
// - 分钟的榜从哪来：main 的板块盘中快照（board-intraday.ts，#2677）已经在交易时段每分钟存一份新浪概念板块资金流向（cn.fundFlow concept，带每个板块的涨跌幅），
//   这里直接读那份快照、每分钟现排一次榜，不另起定时器、不另存一份（合 main 时去掉了本 PR 原来的 cn.boardRanks 每分钟记榜：同一张上游表每分钟取两遍、存两份）。
// - 哪些分钟算数：交易日北京时间 09:30–11:30、13:00–15:00（含两头，cn-board-intraday.ts 的 inSession），共 RANK_MINUTES 分钟。
//   服务没开着、或那一分钟没存上快照的分钟没有榜，补不回来：收盘后查询时来源里写记了几分钟，不悄悄少。
// - 快照只留最近 10 个交易日（board-intraday.ts 的 RETAIN_DAYS）；板块异动收盘后进每日存档，往日的从存档读，不再用这里。

import { inSession, type BoardSnapshot } from '@katanaview/market/cn-board-intraday'
import { settledAt } from './archive.ts'

/** 涨幅榜与跌幅榜各取几个板块（待定，测量票 #2426，见 board-changes.ts 文件头）。 */
export const BOARD_TOP = 10
/** 交易时段（分钟数，含两头）：09:30–11:30 与 13:00–15:00，各 121 个整分钟。 */
const SESSIONS = [
  { from: 9 * 60 + 30, to: 11 * 60 + 30 },
  { from: 13 * 60, to: 15 * 60 },
] as const
/** 一个完整交易日的分钟数：121 + 121。 */
export const RANK_MINUTES = SESSIONS.reduce((sum, span) => sum + span.to - span.from + 1, 0)

export type RankedBoard = { code: string; name: string; changePercent: number | null }
export type RankEntry = { side: 'up' | 'down'; rank: number; board: RankedBoard }

/** 涨幅前 BOARD_TOP 加跌幅前 BOARD_TOP（没有涨跌幅的不排名）；两头重叠的按代码去重，算涨幅榜。 */
export function topBoards(boards: readonly RankedBoard[]): RankEntry[] {
  const ranked = boards
    .filter((board) => board.changePercent !== null)
    .toSorted((a, b) => (b.changePercent as number) - (a.changePercent as number))
  const out: RankEntry[] = ranked.slice(0, BOARD_TOP).map((board, index) => ({ side: 'up', rank: index + 1, board }))
  const seen = new Set(out.map((entry) => entry.board.code))
  ranked
    .slice(-BOARD_TOP)
    .toReversed()
    .forEach((board, index) => {
      if (!seen.has(board.code)) out.push({ side: 'down', rank: index + 1, board })
    })
  return out
}

export type BoardRanks = {
  /** 这一天记过的分钟里进过榜的板块（代码 → 名字）与记了几分钟。 */
  boardsOf(date: string): Promise<{ boards: Map<string, string>; minutes: number }>
}

/** 从板块盘中快照（board-intraday.ts 的存取，只用概念板块）现排每分钟的榜。 */
export function boardRanksOf(load: (date: string, type: 'concept') => Promise<readonly BoardSnapshot[]>): BoardRanks {
  return {
    async boardsOf(date) {
      const boards = new Map<string, string>()
      const minutes = new Set<number>()
      for (const snapshot of await load(date, 'concept')) {
        if (!inSession(snapshot.time)) continue
        minutes.add(snapshot.time)
        for (const entry of topBoards(snapshot.rows)) boards.set(entry.board.code, entry.board.name)
      }
      return { boards, minutes: minutes.size }
    },
  }
}

/** 收盘后（那天 15:05 之后）记到的分钟数不到一整天时的一句话；没缺是 null。 */
export function shortRanksNote(date: string, now: number, minutes: number): string | null {
  if (now < settledAt(date) || minutes >= RANK_MINUTES) return null
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 来源里的原因，给人看，不进界面的翻译
  return `涨跌榜只记到 ${minutes} 分钟（共 ${RANK_MINUTES} 分钟；服务没开着或那一分钟没存上板块盘中快照），没记到的分钟里才进榜的板块没参与聚合`
}
