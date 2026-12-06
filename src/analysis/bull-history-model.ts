// SPDX-License-Identifier: AGPL-3.0-only
import { CN_BULL_WINDOWS, type CnBullWindow } from '@katanaview/market/wire/cn/bull-history'
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 历史牛股（#2729，复盘吧 Z63）的界面模型：cn.bullHistory 的行 → 表格行，按见顶日的年份 / 月份与题材筛（都在服务给的前 200 段里筛，
// 不另取数），给下拉的选项与每项的段数。纯函数，件（BullHistoryView）与单测共用。

/** 题材筛选里「没有题材」那一项的值（服务给 null 的段，界面写「—」）。 */
export const NO_THEME = '__none__'
/** 不筛。 */
export const ALL = 'all'

export type BullParams = { days: CnBullWindow; year: string; month: string; theme: string }

/** 数据模型里的参数（字符串，下拉写回的值）→ 认得的参数；认不出的回到默认（N 20、不筛）。 */
export function bullParams(raw: { days?: unknown; year?: unknown; month?: unknown; theme?: unknown }): BullParams {
  const days = plainText(raw.days)
  const year = plainText(raw.year)
  const month = plainText(raw.month)
  const theme = plainText(raw.theme)
  return {
    days: (CN_BULL_WINDOWS as readonly string[]).includes(days) ? (days as CnBullWindow) : '20',
    year: /^\d{4}$/.test(year) ? year : ALL,
    month: /^(0[1-9]|1[0-2])$/.test(month) ? month : ALL,
    theme: theme || ALL,
  }
}

export type BullRow = TableRow & {
  symbol: string
  name: string
  /** 六位代码（板块标按它认创业板、科创板、北交所）。 */
  code: string
  startDate: string
  peakDate: string
  /** 涨幅（小数，0.25 是 25%；query 已把 % 列换成小数）。 */
  changePercent: number | null
  limitUps: number | null
  maxStreak: number | null
  theme: string | null
  ongoing: boolean
  year: string
  month: string
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 表里的行 → 界面的行；起点或见顶日不是日期的行丢掉（没法归档、也框不出区间）。 */
export function bullRows(rows: readonly TableRow[]): BullRow[] {
  return rows.flatMap((row): BullRow[] => {
    const startDate = plainText(row.startDate)
    const peakDate = plainText(row.peakDate)
    const symbol = plainText(row.symbol)
    if (!DATE.test(startDate) || !DATE.test(peakDate) || !symbol) return []
    const theme = plainText(row.theme)
    return [
      {
        ...row,
        symbol,
        name: plainText(row.name) || symbol,
        code: symbol.split('.')[0] ?? symbol,
        startDate,
        peakDate,
        changePercent: num(row.changePercent),
        limitUps: num(row.limitUps),
        maxStreak: num(row.maxStreak),
        theme: theme || null,
        ongoing: row.ongoing === true,
        year: peakDate.slice(0, 4),
        month: peakDate.slice(5, 7),
      },
    ]
  })
}

const themeKey = (row: BullRow) => row.theme ?? NO_THEME

/** 按参数筛：年份、月份看见顶日（月份不选年份时是各年的同一个月），题材看段的题材（NO_THEME 是没有题材的）。顺序不变（服务按涨幅排好）。 */
export function bullFilter(rows: readonly BullRow[], params: BullParams): BullRow[] {
  return rows.filter(
    (row) =>
      (params.year === ALL || row.year === params.year) &&
      (params.month === ALL || row.month === params.month) &&
      (params.theme === ALL || themeKey(row) === params.theme),
  )
}

export type BullOption = { value: string; count: number }

/**
 * 下拉的选项与段数：年份按全部行数（新的在前）；月份按所选年份里的行数（1 到 12 月的顺序）；题材按所选年月里的行数（多的在前、同数按名字），
 * 没有题材的单列在最后。现在选着、但这一份数里没有的值也列上（段数 0），免得换了 N 以后下拉对不上选中的项。
 */
export function bullOptions(
  rows: readonly BullRow[],
  params: BullParams,
): { years: BullOption[]; months: BullOption[]; themes: BullOption[]; noTheme: number } {
  const count = (values: readonly string[]) => {
    const counts = new Map<string, number>()
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
    return counts
  }
  const withSelected = (counts: Map<string, number>, selected: string) => {
    if (selected !== ALL && selected !== NO_THEME && !counts.has(selected)) counts.set(selected, 0)
    return [...counts].map(([value, total]) => ({ value, count: total }))
  }
  const inYear = rows.filter((row) => params.year === ALL || row.year === params.year)
  const inMonth = inYear.filter((row) => params.month === ALL || row.month === params.month)
  const years = withSelected(count(rows.map((row) => row.year)), params.year).sort((a, b) =>
    a.value < b.value ? 1 : -1,
  )
  const months = withSelected(count(inYear.map((row) => row.month)), params.month).sort((a, b) =>
    a.value < b.value ? -1 : 1,
  )
  const themed = count(inMonth.flatMap((row) => (row.theme ? [row.theme] : [])))
  const themes = withSelected(themed, params.theme).sort(
    (a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0),
  )
  return { years, months, themes, noTheme: inMonth.filter((row) => row.theme === null).length }
}

const BEIJING = '+08:00'
/** 点一行要图摆到的一段：起点那天北京时间零点到见顶那天的最后一刻（日线的开盘时间落在这两头之间，分钟线也是这几天）。 */
export function bullRange(row: Pick<BullRow, 'startDate' | 'peakDate'>): { from: number; to: number } {
  return {
    from: Date.parse(`${row.startDate}T00:00:00${BEIJING}`),
    to: Date.parse(`${row.peakDate}T23:59:59.999${BEIJING}`),
  }
}
