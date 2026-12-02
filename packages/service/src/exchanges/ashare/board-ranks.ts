// SPDX-License-Identifier: AGPL-3.0-only
// 板块涨跌榜的分钟记录（#2430 审查，板块异动 cn.boardChanges 用，见 board-changes.ts）：
// 板块异动只聚合「进过涨跌榜前 BOARD_TOP」的板块（新浪的成分要一个板块一个板块地取，限频，全部几百个取不起）。
// 如果收盘时再按收盘那一刻的榜选板块，早盘领涨、后来回落出榜的板块，它早盘的异动就从时间线上消失，存进存档的也是缺了的版本（#2423 要的是完整回看）。
// 所以交易时段每分钟记下当时的榜：涨幅前 BOARD_TOP 与跌幅前 BOARD_TOP，存进每日存档的 cn.boardRanks 键；聚合用「这一天任一记过的分钟进过榜的板块」的并集。
// - 记什么：一行一个板块一分钟：time（那一分钟的开始）、clock、side（up 涨幅榜 / down 跌幅榜）、rank（从 1 起）、板块代码与名字、涨跌幅（%）。
//   板块不足两倍 BOARD_TOP 时两头会重叠，按代码去重，算涨幅榜。
// - 什么时候记：交易日北京时间 09:30–11:30、13:00–15:00（含两头，同 intraday-series.ts）每分钟一次；定时器每秒响一次、换了分钟才记，早响晚响几毫秒不丢一分钟、不重记。
//   一分钟里记过又响（同一分钟再记）就替换那一分钟的行。服务没开着、或那一分钟取榜失败的分钟没有记录，补不回来：收盘后查询时来源里写记了几分钟，不悄悄少。
// - 存档：整张表每分钟重写一次（存档的写法是临时文件加改名）；一天约 242 分钟 × 20 行，按每行约 100 字节算约 480 KB（没用真数据量过），重启后从存档读回接着记。

import { isTradingDay } from '@katanaview/market/rules'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { settledAt, type Archive } from './archive.ts'
import { beijingDate } from './periods.ts'

/** 涨幅榜与跌幅榜各取几个板块（待定，测量票 #2426，见 board-changes.ts 文件头）。 */
export const BOARD_TOP = 10
/** 存档里的键。 */
export const BOARD_RANKS_KEY = 'cn.boardRanks'
const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
const SECOND = 1000
/** 交易时段（分钟数，含两头）：09:30–11:30 与 13:00–15:00，各 121 个整分钟。 */
const SESSIONS = [
  { from: 9 * 60 + 30, to: 11 * 60 + 30 },
  { from: 13 * 60, to: 15 * 60 },
] as const
/** 一个完整交易日的分钟数：121 + 121。 */
export const RANK_MINUTES = SESSIONS.reduce((sum, span) => sum + span.to - span.from + 1, 0)

const minuteOfDay = (time: number): number => {
  const local = new Date(time + BEIJING)
  return local.getUTCHours() * 60 + local.getUTCMinutes()
}
const inSession = (minute: number): boolean => SESSIONS.some((span) => minute >= span.from && minute <= span.to)
const hhmm = (time: number) => new Date(time + BEIJING).toISOString().slice(11, 16)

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
  /** 记这一分钟的榜（不在交易时段是什么也不做）；取榜失败抛出，调用方记日志。 */
  sample(): Promise<void>
  /** 这一天记过的分钟里进过榜的板块（代码 → 名字）与记了几分钟。 */
  boardsOf(date: string): Promise<{ boards: Map<string, string>; minutes: number }>
}

export type BoardRanksOptions = {
  archive: Archive
  /** 新浪概念板块清单与涨跌幅（cn.fundFlow concept）。 */
  boards: () => Promise<readonly RankedBoard[]>
  now?: () => number
}

export function createBoardRanks(options: BoardRanksOptions): BoardRanks {
  const now = options.now ?? Date.now
  /** 在记的这一天的行留在内存里，免得每分钟读一遍存档；别的日子每次读存档。 */
  let held: { date: string; rows: DatasetRow[] } | null = null

  async function rowsOf(date: string): Promise<DatasetRow[]> {
    if (held?.date === date) return held.rows
    return [...((await options.archive.read(date, BOARD_RANKS_KEY))?.rows ?? [])]
  }

  return {
    async sample() {
      const at = now()
      const date = beijingDate(at)
      if (!isTradingDay(date, 'cn') || !inSession(minuteOfDay(at))) return
      const time = Math.floor(at / MINUTE) * MINUTE
      const entries = topBoards(await options.boards())
      if (entries.length === 0) throw new Error('板块清单里没有带涨跌幅的板块，这一分钟没记榜')
      const rows = [
        ...(await rowsOf(date)).filter((row) => row.time !== time),
        ...entries.map((entry): DatasetRow => ({
          time,
          clock: hhmm(time),
          side: entry.side,
          rank: entry.rank,
          code: entry.board.code,
          name: entry.board.name,
          changePercent: entry.board.changePercent,
        })),
      ]
      await options.archive.write(date, BOARD_RANKS_KEY, {
        dataset: BOARD_RANKS_KEY,
        asOf: time,
        availableAt: at,
        source: { provider: 'sina', fallback: false },
        rows,
      })
      held = { date, rows }
    },
    async boardsOf(date) {
      const rows = await rowsOf(date)
      const boards = new Map<string, string>()
      const minutes = new Set<number>()
      for (const row of rows) {
        if (typeof row.code === 'string' && typeof row.name === 'string') boards.set(row.code, row.name)
        if (typeof row.time === 'number') minutes.add(row.time)
      }
      return { boards, minutes: minutes.size }
    },
  }
}

/**
 * 开始每分钟记榜；返回停止函数。定时器每秒响一次，换了分钟才记，一轮没跑完又响就不另起一轮。
 * 不让位给前台请求：错过的那一分钟补不回来（同 intraday-series.ts）。
 */
export function startBoardRanks(options: {
  clock: ServiceClock
  ranks: BoardRanks
  log?: (message: string, error?: unknown) => void
}): () => void {
  const { clock, ranks, log } = options
  let running = false
  let recorded = Number.NEGATIVE_INFINITY
  /** 一分钟取榜失败后放弃这一分钟，不每秒重试上游（失败的请求不进缓存）。 */
  let failed = Number.NEGATIVE_INFINITY

  function run() {
    const minute = Math.floor(clock.now() / MINUTE) * MINUTE
    if (running || recorded >= minute || failed === minute) return
    running = true
    ranks
      .sample()
      .then(() => {
        recorded = Math.max(recorded, minute)
      })
      .catch((error: unknown) => {
        failed = minute
        log?.(`A 股板块涨跌榜：${hhmm(minute)} 这一分钟没记上`, error)
      })
      .finally(() => {
        running = false
      })
  }

  run()
  return clock.every(SECOND, run)
}

/** 收盘后（那天 15:05 之后）记到的分钟数不到一整天时的一句话；没缺是 null。 */
export function shortRanksNote(date: string, now: number, minutes: number): string | null {
  if (now < settledAt(date) || minutes >= RANK_MINUTES) return null
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 来源里的原因，给人看，不进界面的翻译
  return `涨跌榜只记到 ${minutes} 分钟（共 ${RANK_MINUTES} 分钟；服务没开着或那一分钟取榜失败），没记到的分钟里才进榜的板块没参与聚合`
}
