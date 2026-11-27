// SPDX-License-Identifier: AGPL-3.0-only
// 板块异动 cn.boardChanges（#2423，标准定义在 market wire/cn/board-changes.ts）：个股异动（cn.changes）按板块成分按分钟聚合。
// 为什么自己聚合：东方财富有板块异动页（quote.eastmoney.com/changes/boards/…），页面显示「板块当日异动」，但逐分钟的时间线接口没有公开文档，
// 沙箱连不上东方财富，也没法抓包核对（待核对）；我印象里 akshare 的 stock_board_change_em 用的 push2ex 的 getAllBKChanges 给的是按板块的当日汇总
// （异动次数、最频繁的个股），没有时刻——这一条同样没核对。没有时间线，图上就没法标在哪一分钟，所以由我们自己聚合。
// 口径（都是我们自定的，不是上游的）：
// - 参与的板块：新浪概念板块（cn.fundFlow 的 concept 表，和 cn.boardMembers 同一家）里涨幅前 BOARD_TOP 个加跌幅前 BOARD_TOP 个（两头各取，领跌的板块也能出现）。成分要一个板块一个板块地取
//   （新浪限频，每页隔 5 秒，见 board-members.ts），全部几百个板块取不起。
// - 一个板块在一分钟里「异动」：这一分钟里它至少有 MIN_STOCKS 只成分股出现个股异动。一只票在几个板块里就算在几个板块里。
// - 方向：这些异动里偏多类（CN_CHANGE_TYPES 里 side 为 up 的）与偏空类（side 为 down 的）的条数比，多的一方；相等是 mixed。
// 待定（测量票 #2426）：BOARD_TOP 与 MIN_STOCKS 没有实测依据，是按「一屏图上标得下」估的；定了以后只改这里。
// 已知限制：参与的板块按「取数那一刻」的涨跌幅排名选，所以早盘领涨、之后回落出榜的板块，它早盘的异动收盘后不在时间线上，
// 收盘后存进存档的就是这个缺了的版本。要补得按分钟存下当时的排名，另开票。
// 取不到成分的板块不参与，数量写进表的 source.incomplete，不悄悄少。

import { CN_BOARD_CHANGES, type CnBoardChangeDirection } from '@katanaview/market/wire/cn/board-changes'
import { CN_CHANGE_TYPES } from '@katanaview/market/wire/cn/changes'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { sessionDate } from './changes.ts'
import { createTableCache } from './table-cache.ts'

/** 涨幅榜与跌幅榜各取几个板块参与聚合（待定，见文件头）。 */
export const BOARD_TOP = 10
/** 一分钟里至少几只成分股异动才算板块异动（待定，见文件头）。 */
export const MIN_STOCKS = 3
const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
const REFRESH_SECONDS = 30

const UP_TYPES: ReadonlySet<string> = new Set(
  CN_CHANGE_TYPES.filter((type) => type.side === 'up').map((type) => type.id),
)

export const boardChangesSpec = (): DatasetSpec =>
  describeDataset(CN_BOARD_CHANGES, {
    refresh: { kind: 'interval', seconds: REFRESH_SECONDS },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Derived: Eastmoney stock changes grouped by Sina concept-sector members, per minute; latest session only',
    },
  })

export type BoardMembership = { code: string; name: string; symbols: ReadonlySet<string> }

const hhmm = (time: number) => new Date(time + BEIJING).toISOString().slice(11, 16)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 个股异动行 × 板块成分 → 板块异动行（最新的在前）。纯函数。 */
export function aggregateBoardChanges(
  changes: readonly DatasetRow[],
  boards: readonly BoardMembership[],
  minStocks = MIN_STOCKS,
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
      const up = inside.filter((row) => UP_TYPES.has(String(row.type))).length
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

export type BoardChangesOptions = {
  /** 全部 22 类的个股异动（changes.ts 的 query）。 */
  changes: () => Promise<DatasetTable>
  /** 新浪概念板块清单，带涨跌幅（cn.fundFlow concept）。 */
  boards: () => Promise<readonly { code: string; name: string; changePercent: number | null }[]>
  /** 一个板块（新浪代码）的成分（cn.boardMembers）。 */
  members: (code: string) => Promise<DatasetTable>
  now?: () => number
}

export function createBoardChanges(options: BoardChangesOptions) {
  const now = options.now ?? Date.now
  const shared = createTableCache(now)

  async function load(): Promise<DatasetTable> {
    const changes = await options.changes()
    const ranked = [...(await options.boards())]
      .filter((board) => board.changePercent !== null)
      .sort((a, b) => (b.changePercent as number) - (a.changePercent as number))
    // 两头各取：涨幅前 BOARD_TOP 个和跌幅前 BOARD_TOP 个，领跌的板块也能出现（通达信 7-2：引发大盘上涨或下跌的领先板块）。板块不足两倍时两头会重叠，按代码去重。
    const list = [
      ...new Map([...ranked.slice(0, BOARD_TOP), ...ranked.slice(-BOARD_TOP)].map((b) => [b.code, b])).values(),
    ]
    const settled = await Promise.allSettled(list.map((board) => options.members(board.code)))
    const memberships: BoardMembership[] = []
    const lost: string[] = []
    settled.forEach((result, index) => {
      const board = list[index]!
      if (result.status === 'fulfilled')
        memberships.push({ ...board, symbols: new Set(result.value.rows.map((row) => String(row.symbol))) })
      else lost.push(board.name)
    })
    const incompleteParts = [
      changes.source.incomplete,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 来源里的原因，给人看，不进界面的翻译
      lost.length > 0 ? `${lost.length} 个板块没取到成分，不参与聚合：${lost.join('、')}` : null,
    ].filter((part): part is string => !!part)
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
