// SPDX-License-Identifier: AGPL-3.0-only
import { bullOverlap, bullPeers, CN_BULL_WINDOWS } from '@katanaview/market/cn-bull-history'
import type { TableRow } from './table-rows'

// 「历史牛股」件（BullHistory，复盘吧 Z63 / Z102，#2990）的界面模型：读 cn.bullHistory 与 cn.bullPath 的行、按年 / 月 / 题材 / 板块标签筛、
// 同期对照、走势小图取哪一段。纯函数；算法在市场包 cn-bull-history.ts，这里不重算。
// 数据集里百分比列（gainPercent、drawdownPercent）经 query 已换成比例（0.5 是 50%），这里照比例存。

/** 板块标签：四个板块加 ST；筛选是「筛掉哪几个」，默认都留着（#2990：都保留，打标签，可筛掉）。 */
export const BULL_TAGS = ['main', 'chinext', 'star', 'bse', 'st'] as const
export type BullTag = (typeof BULL_TAGS)[number]

export type BullRow = {
  rank: number
  symbol: string
  name: string
  board: Exclude<BullTag, 'st'> | null
  st: boolean
  /** 涨幅（比例）。 */
  gain: number
  startDate: string
  topDate: string
  days: number
  startClose: number | null
  topClose: number | null
  limitUps: number
  maxStreak: number
  theme: string | null
  themeNote: 'noArchive' | 'noReason' | null
  themeDays: number
  /** 见顶后 5 日回撤（比例，≤ 0）；不足 5 日是 null。 */
  drawdown: number | null
  afterDays: number
  startIndex: number
  topIndex: number
  archiveFrom: string | null
  archiveTo: string | null
  archiveDays: number | null
  /** 这一行实际是几日窗口（要的 N 存档不够时，服务给小一档）。 */
  window: number | null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const DATE = /^\d{4}-\d{2}-\d{2}$/
const BOARDS: readonly string[] = ['main', 'chinext', 'star', 'bse']

/** 数据集的行 → BullRow；缺了必需的列（代码、涨幅、两个日子、两个序号）的行不要。 */
export function parseBullRows(rows: readonly TableRow[]): BullRow[] {
  return rows.flatMap((row): BullRow[] => {
    const gain = num(row.gainPercent)
    const startIndex = num(row.startIndex)
    const topIndex = num(row.topIndex)
    const symbol = text(row.symbol)
    const startDate = text(row.startDate)
    const topDate = text(row.topDate)
    if (!symbol || gain === null || startIndex === null || topIndex === null) return []
    if (!DATE.test(startDate) || !DATE.test(topDate)) return []
    const board = text(row.board)
    const note = text(row.themeNote)
    return [
      {
        rank: num(row.rank) ?? 0,
        symbol,
        name: text(row.name) || symbol,
        board: BOARDS.includes(board) ? (board as BullRow['board']) : null,
        st: row.st === true,
        gain,
        startDate,
        topDate,
        days: num(row.days) ?? topIndex - startIndex,
        startClose: num(row.startClose),
        topClose: num(row.topClose),
        limitUps: num(row.limitUps) ?? 0,
        maxStreak: num(row.maxStreak) ?? 0,
        theme: text(row.theme) || null,
        themeNote: note === 'noArchive' || note === 'noReason' ? note : null,
        themeDays: num(row.themeDays) ?? 0,
        drawdown: num(row.drawdownPercent),
        afterDays: num(row.afterDays) ?? 0,
        startIndex,
        topIndex,
        archiveFrom: DATE.test(text(row.archiveFrom)) ? text(row.archiveFrom) : null,
        archiveTo: DATE.test(text(row.archiveTo)) ? text(row.archiveTo) : null,
        archiveDays: num(row.archiveDays),
        window: num(row.window),
      },
    ]
  })
}

/** 一行的标签：板块，加上 ST。 */
export const tagsOf = (row: BullRow): BullTag[] => [
  ...(row.board ? [row.board] : []),
  ...(row.st ? ['st' as const] : []),
]

export type BullParams = {
  days: '10' | '20' | '60'
  /** 见顶年份（'2026'），空是全部。 */
  year: string
  /** 见顶月份（'1'–'12'），空是全部。 */
  month: string
  /** 题材，空是全部。 */
  theme: string
  /** 筛掉的标签。 */
  exclude: BullTag[]
  /** 选中的那只（代码），空是没选。 */
  pick: string
}

const WINDOW_TEXTS: readonly string[] = CN_BULL_WINDOWS.map(String)

/** 数据模型的 /params → BullParams；认不出的值当没写。 */
export function parseBullParams(params: Readonly<Record<string, unknown>>): BullParams {
  const days = text(params.days)
  const year = text(params.year)
  const month = text(params.month)
  return {
    days: (WINDOW_TEXTS.includes(days) ? days : '20') as BullParams['days'],
    year: /^\d{4}$/.test(year) ? year : '',
    month: /^(?:[1-9]|1[0-2])$/.test(month) ? month : '',
    theme: text(params.theme),
    exclude: text(params.exclude)
      .split(',')
      .filter((tag): tag is BullTag => (BULL_TAGS as readonly string[]).includes(tag)),
    pick: text(params.pick),
  }
}

/** 按见顶日的年、月，题材，板块标签筛（标签：带着任一个被筛掉的标签就不要）。 */
export function filterBull(rows: readonly BullRow[], params: Omit<BullParams, 'days' | 'pick'>): BullRow[] {
  const excluded = new Set(params.exclude)
  return rows.filter((row) => {
    if (params.year && row.topDate.slice(0, 4) !== params.year) return false
    if (params.month && Number(row.topDate.slice(5, 7)) !== Number(params.month)) return false
    if (params.theme && row.theme !== params.theme) return false
    return !tagsOf(row).some((tag) => excluded.has(tag))
  })
}

/** 出现过的见顶年份，新的在前。 */
export const yearsOf = (rows: readonly BullRow[]): string[] =>
  [...new Set(rows.map((row) => row.topDate.slice(0, 4)))].sort().reverse()

/** 出现过的见顶月份（1–12，从小到大）；year 给了只看那一年。 */
export const monthsOf = (rows: readonly BullRow[], year: string): number[] =>
  [
    ...new Set(
      rows.filter((row) => !year || row.topDate.startsWith(year)).map((row) => Number(row.topDate.slice(5, 7))),
    ),
  ].sort((a, b) => a - b)

/** 题材与它当了几只票的题材，多的在前，同数按名字（码点）；只数有题材的行。 */
export function themeCounts(rows: readonly BullRow[]): { theme: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const row of rows) if (row.theme) counts.set(row.theme, (counts.get(row.theme) ?? 0) + 1)
  return [...counts]
    .map(([theme, count]) => ({ theme, count }))
    .sort((a, b) => b.count - a.count || (a.theme < b.theme ? -1 : a.theme > b.theme ? 1 : 0))
}

/** 存档覆盖 days 个交易日时，哪几档窗口算不了（N 日要 N + 1 天）。 */
export const unfitWindows = (days: number): number[] => CN_BULL_WINDOWS.filter((n) => days < n + 1)

/** 回看范围：每行都带存档的起止与天数，取第一行的（同一张表每行一样）。 */
export function coverageOf(rows: readonly BullRow[]): { from: string; to: string; days: number } | null {
  const first = rows.find((row) => row.archiveFrom && row.archiveTo && row.archiveDays !== null)
  return first ? { from: first.archiveFrom!, to: first.archiveTo!, days: first.archiveDays! } : null
}

export type BullPeer = BullRow & { overlap: number }

/**
 * 同期对照：跟选中那一段区间重叠不少于一半的其它票，按涨幅取前 10（市场包 bullPeers）。只按板块标签筛（筛掉的不进来），
 * 不按年、月、题材筛：同期就是看同一段时间里别的票。overlap 是重叠占选中区间的比例。
 */
export function peersOf(rows: readonly BullRow[], selected: BullRow, exclude: readonly BullTag[]): BullPeer[] {
  const pool = filterBull(rows, { year: '', month: '', theme: '', exclude: [...exclude] })
  return bullPeers(pool, selected).map((row) => ({ ...row, overlap: bullOverlap(selected, row) }))
}

export type PathPoint = { date: string; close: number; limitUp: boolean; segment: number }

/** cn.bullPath 的行 → 点。 */
export function parsePath(rows: readonly TableRow[]): PathPoint[] {
  return rows.flatMap((row) => {
    const close = num(row.close)
    const date = text(row.date)
    if (close === null || !DATE.test(date)) return []
    return [{ date, close, limitUp: row.limitUp === true, segment: num(row.segment) ?? 0 }]
  })
}

/** 小图画哪一段：启动日前 pad 个交易日到见顶日后 after 个交易日（这只票自己的交易日）；启动或见顶不在走势里是 null。 */
export function pathWindow(
  points: readonly PathPoint[],
  row: Pick<BullRow, 'startDate' | 'topDate'>,
  pad = 8,
  after = 8,
): { points: PathPoint[]; start: number; top: number } | null {
  const start = points.findIndex((point) => point.date === row.startDate)
  const top = points.findIndex((point) => point.date === row.topDate)
  if (start < 0 || top < start) return null
  const from = Math.max(0, start - pad)
  const to = Math.min(points.length - 1, top + after)
  return { points: points.slice(from, to + 1), start: start - from, top: top - from }
}
