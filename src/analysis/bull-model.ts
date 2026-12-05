// SPDX-License-Identifier: AGPL-3.0-only
import { CN_BULL_WINDOWS, type CnBullWindow } from '@katanaview/market/wire/cn/history'
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 「近一年牛股」的界面模型（#2724，复盘吧 Z63 / Z102）：由 cn.bullHistory 的一张表（市场包 wire/cn/history.ts）算月份条、
// 每行的路径与涨停点、窄格收哪几列。纯函数，不碰 DOM 与数据源。query 取来的表里单位是 % 的列已换成小数（changePercent、peakPercent、
// drawdownPercent）；path 是文字列，仍是百分数。

export type BullParams = {
  window: CnBullWindow
  /** 'all' 或起点所在的月份 YYYY-MM。 */
  month: string
  bse: 'exclude' | 'include'
}

const MONTH = /^\d{4}-\d{2}$/

/** 数据模型里的参数（分段、下拉写的是字符串）→ 模型参数；认不出的回默认（20 日：复盘吧 Z63 页面默认停在中间那档，待核对；全部月份；排除北交所）。 */
export function bullParams(raw: { window?: unknown; month?: unknown; bse?: unknown }): BullParams {
  const window = plainText(raw.window)
  const month = plainText(raw.month)
  return {
    window: (CN_BULL_WINDOWS as readonly string[]).includes(window) ? (window as CnBullWindow) : '20',
    month: MONTH.test(month) ? month : 'all',
    bse: raw.bse === 'include' ? 'include' : 'exclude',
  }
}

export type BullRow = TableRow & {
  symbol: string
  name: string
  /** 起点所在的月份。 */
  month: string
  startDate: string
  /** 逐日累计涨幅（%）。 */
  path: number[]
  /** 逐日是不是涨停（跟 path 一样长）。 */
  limits: boolean[]
  changePercent: number | null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 表的行 → 界面行；没有代码或起点的行扔掉（不是这张表的形状）。 */
export function bullRows(rows: readonly TableRow[]): BullRow[] {
  return rows.flatMap((row): BullRow[] => {
    const symbol = plainText(row.symbol)
    const startDate = plainText(row.startDate)
    if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return []
    const path = plainText(row.path)
      .split(',')
      .map(Number)
      .filter((value) => Number.isFinite(value))
    const mask = plainText(row.limitDays)
    return [
      {
        ...row,
        symbol,
        name: plainText(row.name) || symbol,
        month: startDate.slice(0, 7),
        startDate,
        path,
        limits: path.map((_, at) => mask[at] === '1'),
        changePercent: num(row.changePercent),
      },
    ]
  })
}

export type BullMeta = {
  archiveFrom: string | null
  /** 涨停原因存档从哪天起；没有是 null。 */
  reasonFrom: string | null
  archiveDays: number | null
  archiveWanted: number | null
  /** 最晚的窗口终点（表里没有终点列时取最晚的 lastDate）：月份条画到这个月。 */
  endDate: string | null
}

/** 存档的几项（每行都带同样的值，取第一行）。 */
export function bullMeta(rows: readonly TableRow[]): BullMeta {
  const first = rows[0]
  const latest = rows
    .map((row) => plainText(row.lastDate))
    .filter(Boolean)
    .sort()
    .at(-1)
  return {
    archiveFrom: first ? plainText(first.archiveFrom) || null : null,
    reasonFrom: first ? plainText(first.reasonFrom) || null : null,
    archiveDays: first ? num(first.archiveDays) : null,
    archiveWanted: first ? num(first.archiveWanted) : null,
    endDate: latest ?? null,
  }
}

export type BullMonth = { month: string; count: number; best: BullRow | null }

const nextMonth = (month: string): string => {
  const [year, m] = month.split('-').map(Number) as [number, number]
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`
}

/**
 * 月份条：从存档的第一个月到最后一个月，每月一项（没有起涨入榜的月份也在，只数是 0，柱不画）；best 是那个月起涨的里涨幅最大的。
 * 存档的月份不知道时（表是空的）退回行里出现过的月份。
 */
export function bullMonths(rows: readonly BullRow[], meta: Pick<BullMeta, 'archiveFrom' | 'endDate'>): BullMonth[] {
  const seen = rows.map((row) => row.month).sort()
  const from = meta.archiveFrom?.slice(0, 7) ?? seen[0]
  const to = meta.endDate?.slice(0, 7) ?? seen.at(-1)
  if (!from || !to || from > to) return []
  const out: BullMonth[] = []
  for (let month = from; month <= to && out.length < 36; month = nextMonth(month)) {
    const inMonth = rows.filter((row) => row.month === month)
    const best = inMonth.reduce<BullRow | null>(
      (top, row) => (top === null || (row.changePercent ?? -Infinity) > (top.changePercent ?? -Infinity) ? row : top),
      null,
    )
    out.push({ month, count: inMonth.length, best })
  }
  return out
}

/** 按选的月份筛；'all' 不筛。 */
export const bullFiltered = (rows: readonly BullRow[], month: string): BullRow[] =>
  month === 'all' ? [...rows] : rows.filter((row) => row.month === month)

/**
 * 主表的列与窄格收列的次序。宽是每列不拉伸时大约要多宽（像素，含格子内距 14）：排名 32、名称 150（圆标 24 加名称上限约 8 个汉字，
 * 长名省略号、悬停看全名）、区间涨幅 84（「+3733.1%」）、起止 140（「25-12-11 → 26-01-08」18 个等宽字）、路径 110（迷你图 96）、原因 120。
 * 依据：推导——数据字号 12px 下等宽数字约 7px、汉字约 12–13px，加 DataTable 的格子内距；实测——2026-12-06 在 831px 宽的格子里量到
 * 拉伸后的表头宽（排名 37、名称 162、区间涨幅 87、最长连板 79、路径 137，合计 830），按比例倒推不拉伸的宽跟上面差不到 10%。
 * 收列次序：见顶日、起止、涨停天数、最长连板、上涨原因、距顶回撤、窗口路径；排名、名称、区间涨幅一直留着。
 */
export const BULL_COLUMNS = [
  { key: 'rank', width: 32 },
  { key: 'name', width: 150 },
  { key: 'changePercent', width: 84 },
  { key: 'span', width: 140 },
  { key: 'limitUpDays', width: 44 },
  { key: 'maxStreak', width: 66 },
  { key: 'path', width: 110 },
  { key: 'peakDate', width: 70 },
  { key: 'drawdownPercent', width: 74 },
  { key: 'reason', width: 120 },
] as const
export type BullColumnKey = (typeof BULL_COLUMNS)[number]['key']
export const BULL_DROP_ORDER: readonly BullColumnKey[] = [
  'peakDate',
  'span',
  'limitUpDays',
  'maxStreak',
  'reason',
  'drawdownPercent',
  'path',
]

/** 这么宽放得下哪几列：按收列次序一列一列收，直到估的总宽放得下；宽度不知道（服务端渲染）时全留。 */
export function bullColumnsFor(width: number | null): { kept: BullColumnKey[]; dropped: BullColumnKey[] } {
  const all = BULL_COLUMNS.map((column) => column.key)
  if (width === null) return { kept: all, dropped: [] }
  const dropped: BullColumnKey[] = []
  const total = () =>
    BULL_COLUMNS.filter((column) => !dropped.includes(column.key)).reduce((sum, column) => sum + column.width, 0)
  for (const key of BULL_DROP_ORDER) {
    if (total() <= width) break
    dropped.push(key)
  }
  return { kept: all.filter((key) => !dropped.includes(key)), dropped }
}

/** 日期写短：同一年的终点只写月-日（「26-03-13 → 04-10」），跨年的两头都写年。 */
export function spanText(start: string, end: string): string {
  if (!start) return '—'
  const short = (date: string) => date.slice(2)
  if (!end) return short(start)
  return end.slice(0, 4) === start.slice(0, 4) ? `${short(start)} → ${end.slice(5)}` : `${short(start)} → ${short(end)}`
}

/** 存档还差几天攒满（含后台还在回补的、和取不到而永远缺的日子：都照实写差几天）；攒满了、或不知道是 null。 */
export function backfillLeft(meta: Pick<BullMeta, 'archiveDays' | 'archiveWanted'>): number | null {
  if (meta.archiveDays === null || meta.archiveWanted === null) return null
  const left = meta.archiveWanted - meta.archiveDays
  return left > 0 ? left : null
}
