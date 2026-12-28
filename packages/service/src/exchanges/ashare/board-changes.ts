// SPDX-License-Identifier: AGPL-3.0-only
// 板块异动 cn.boardChanges（#2423，标准定义在 market wire/cn/board-changes.ts）：个股异动（cn.changes）按板块成分按分钟聚合。
// 为什么自己聚合：东方财富有板块异动页（quote.eastmoney.com/changes/boards/…），页面显示「板块当日异动」，但逐分钟的时间线接口没有公开文档，
// 沙箱连不上东方财富，也没法抓包核对（待核对）；我印象里 akshare 的 stock_board_change_em 用的 push2ex 的 getAllBKChanges 给的是按板块的当日汇总
// （异动次数、最频繁的个股），没有时刻——这一条同样没核对。没有时间线，图上就没法标在哪一分钟，所以由我们自己聚合。
// 口径（都是我们自定的，不是上游的）：
// - 参与的板块：新浪概念板块（cn.fundFlow 的 concept 表，和 cn.boardMembers 同一家）里，当天任一采样分钟进过涨幅前 BOARD_TOP 或跌幅前 BOARD_TOP 的板块的并集
//   （两头各取，领跌的板块也能出现）。每个交易分钟的涨跌榜前 BOARD_TOP 名从板块盘中快照现排（board-ranks.ts，见下），收盘后聚合用的是这一天所有采样分钟的并集，不是收盘那一刻的榜，
//   所以早盘领涨、后来回落出榜的板块，它早盘的异动收盘后和次日回看都还在（#2430 审查；#2423 要的是完整回看）。成分要一个板块一个板块地取
//   （新浪限频，每页隔 5 秒，见 board-members.ts），全部几百个板块取不起，并集的大小没在真上游量过（待测，见 #2426）。
// - 涨跌榜的记录：main 的板块盘中快照（board-intraday.ts）交易日 09:30–11:30、13:00–15:00 每分钟存一份新浪概念板块涨跌幅，这里按那份快照排榜。
//   服务没开着、或那一分钟没存上快照的分钟没有记录，补不回来；收盘后查询时来源里写记了几分钟（共 242 分钟），没记到的分钟里才进榜的板块没参与聚合。
// - 一个板块在一分钟里「异动」：这一分钟里它至少有 MIN_STOCKS 只成分股出现个股异动。一只票在几个板块里就算在几个板块里。
// - 方向：这些异动里偏多类（CN_CHANGE_TYPES 里 side 为 up 的）与偏空类（side 为 down 的）的条数比，多的一方；相等是 mixed。
// 待定（测量票 #2426）：BOARD_TOP 与 MIN_STOCKS 没有实测依据，是按「一屏图上标得下」估的；定了以后只改这里。
// 取不到成分的板块不参与，数量写进表的 source.incomplete，不悄悄少；全部板块都取不到成分时不回成功的空表，报错（下一次照常重取）。

import { CN_BOARD_CHANGES, type CnBoardChangeDirection } from '@katanaview/market/wire/cn/board-changes'
import { CN_CHANGE_TYPES, type CnChangeSide } from '@katanaview/market/wire/cn/changes'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { BOARD_TOP, shortRanksNote, topBoards, type BoardRanks, type RankedBoard } from './board-ranks.ts'
import { sessionDate } from './changes.ts'
import { createTableCache } from './table-cache.ts'

/** 一分钟里至少几只成分股异动才算板块异动（待定，见文件头）。 */
export const MIN_STOCKS = 3
const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
const REFRESH_SECONDS = 30

/** 偏多的个股异动类型（按 side 字段取，不按在列表里的位置）。 */
export const upTypesOf = (types: readonly { id: string; side: CnChangeSide }[]): ReadonlySet<string> =>
  new Set(types.filter((type) => type.side === 'up').map((type) => type.id))
const UP_TYPES = upTypesOf(CN_CHANGE_TYPES)

export const boardChangesSpec = (): DatasetSpec =>
  describeDataset(CN_BOARD_CHANGES, {
    refresh: { kind: 'interval', seconds: REFRESH_SECONDS },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Derived: Eastmoney stock changes grouped by Sina concept-sector members, per minute; latest session only',
    },
  })

export { BOARD_TOP }

export type BoardMembership = { code: string; name: string; symbols: ReadonlySet<string> }

const hhmm = (time: number) => new Date(time + BEIJING).toISOString().slice(11, 16)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 个股异动行 × 板块成分 → 板块异动行（最新的在前）。纯函数。 */
export function aggregateBoardChanges(
  changes: readonly DatasetRow[],
  boards: readonly BoardMembership[],
  minStocks = MIN_STOCKS,
  upTypes: ReadonlySet<string> = UP_TYPES,
): DatasetRow[] {
  const byMinute = new Map<number, DatasetRow[]>()
  for (const row of changes) {
    const time = num(row.time)
    if (time === null) continue
    const minute = Math.floor(time / MINUTE) * MINUTE
    byMinute.set(minute, [...(byMinute.get(minute) ?? []), row])
  }
  const out: DatasetRow[] = []
  for (const [minute, rows] of byMinute)
    for (const board of boards) {
      const inside = rows.filter((row) => board.symbols.has(String(row.symbol)))
      const stocks = new Set(inside.map((row) => String(row.symbol)))
      if (stocks.size < minStocks) continue
      const up = inside.filter((row) => upTypes.has(String(row.type))).length
      const down = inside.length - up
      const direction: CnBoardChangeDirection = up > down ? 'up' : down > up ? 'down' : 'mixed'
      const changes = inside.map((row) => num(row.changePercent)).filter((value) => value !== null)
      const leader = inside.reduce<DatasetRow | null>(
        (best, row) =>
          best === null || Math.abs(num(row.changePercent) ?? 0) > Math.abs(num(best.changePercent) ?? 0) ? row : best,
        null,
      )
      const counts = new Map<string, number>()
      for (const row of inside) counts.set(String(row.type), (counts.get(String(row.type)) ?? 0) + 1)
      const type = [...counts.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0]
      out.push({
        time: minute,
        clock: hhmm(minute),
        board: board.name,
        boardCode: board.code,
        direction,
        stocks: stocks.size,
        changePercent:
          changes.length > 0
            ? Math.round((changes.reduce((sum, value) => sum + value, 0) / changes.length) * 100) / 100
            : null,
        leaderSymbol: leader ? String(leader.symbol) : null,
        leaderName: leader ? String(leader.name) : null,
        type,
      })
    }
  // 最新的在前；同一分钟里涨跌幅绝对值大的在前（图上标签先标最强的）。
  return out.sort(
    (a, b) =>
      (b.time as number) - (a.time as number) ||
      Math.abs(num(b.changePercent) ?? 0) - Math.abs(num(a.changePercent) ?? 0) ||
      String(a.boardCode).localeCompare(String(b.boardCode)),
  )
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 来源里的原因，给人看，不进界面的翻译 */
const lostText = (lost: readonly string[]) => `${lost.length} 个板块没取到成分，不参与聚合：${lost.join('、')}`
const allLostText = (count: number, reason: string) => `${count} 个板块的成分全都没取到，没法聚合板块异动：${reason}`
const NO_RANKS = '这台服务没有板块分钟榜，只按此刻涨跌幅榜上的板块聚合，早先上过榜又掉出去的板块不在里面'
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 这张表缺的东西当天还能补上（板块成分请求失败）时返回原因；分钟没记到、异动翻页不全这类补不回来的是 null。 */
export const retryableGap = (table: DatasetTable): string | null => {
  const why = table.source.incomplete
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 认的是上面 lostText 写的原因
  return why?.includes('个板块没取到成分') ? why : null
}

export type BoardChangesOptions = {
  /** 全部 22 类的个股异动（changes.ts 的 query）。 */
  changes: () => Promise<DatasetTable>
  /** 新浪概念板块清单，带涨跌幅（cn.fundFlow concept）。 */
  boards: () => Promise<readonly RankedBoard[]>
  /** 一个板块（新浪代码）的成分（cn.boardMembers）。 */
  members: (code: string) => Promise<DatasetTable>
  /** 每分钟的涨跌榜（board-ranks.ts，读板块盘中快照）；不给就只按此刻的榜选板块（没有快照存取的运行方式，如测试车道）。 */
  ranks?: Pick<BoardRanks, 'boardsOf'>
  now?: () => number
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createBoardChanges(options: BoardChangesOptions) {
  const now = options.now ?? Date.now
  const shared = createTableCache(now)

  async function load(): Promise<DatasetTable> {
    const date = sessionDate(now())
    const changes = await options.changes()
    // 参与聚合的板块：这一天任一记过的分钟进过涨幅前 BOARD_TOP 或跌幅前 BOARD_TOP 的板块，加上此刻的榜（还没记到的分钟、没有定时记榜时靠它）。
    const recorded = options.ranks ? await options.ranks.boardsOf(date) : null
    const named = new Map<string, string>(recorded?.boards)
    for (const entry of topBoards(await options.boards())) named.set(entry.board.code, entry.board.name)
    const list = [...named].map(([code, name]) => ({ code, name }))
    const settled = await Promise.allSettled(list.map((board) => options.members(board.code)))
    const memberships: BoardMembership[] = []
    const lost: string[] = []
    const reasons: string[] = []
    settled.forEach((result, index) => {
      const board = list[index]!
      if (result.status === 'fulfilled')
        memberships.push({ ...board, symbols: new Set(result.value.rows.map((row) => String(row.symbol))) })
      else {
        lost.push(board.name)
        reasons.push(messageOf(result.reason))
      }
    })
    // 全部板块的成分都没取到：不回成功的空表（空表看起来就是「这一天没有板块异动」），报错、不进缓存，下一次照常重取。部分取到的照旧降级，数量写进来源。
    if (list.length > 0 && memberships.length === 0)
      throw new WireError('source_error', allLostText(lost.length, reasons[0] ?? ''), {
        code: 'error',
        text: allLostText(lost.length, reasons[0] ?? ''),
      })
    // 没有分钟榜存取就只剩此刻的榜：同样写进来源，不悄悄缩小范围。
    const short = recorded ? shortRanksNote(date, now(), recorded.minutes) : NO_RANKS
    const incompleteParts = [changes.source.incomplete, lost.length > 0 ? lostText(lost) : null, short].filter(
      (part): part is string => !!part,
    )
    return {
      dataset: CN_BOARD_CHANGES.id,
      asOf: changes.asOf,
      availableAt: changes.availableAt,
      source: {
        provider: 'eastmoney',
        fallback: false,
        ...(incompleteParts.length > 0 ? { incomplete: incompleteParts.join('; ') } : {}),
      },
      rows: aggregateBoardChanges(changes.rows, memberships),
    }
  }

  return {
    /** 最近一个交易日的板块异动；往日的由日序列存档（day-series.ts）读，不走这里。 */
    query(): Promise<DatasetTable> {
      return shared(`${sessionDate(now())}`, REFRESH_SECONDS * 1000, load)
    },
  }
}
