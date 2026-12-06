// SPDX-License-Identifier: AGPL-3.0-only
import {
  CN_ANNOUNCEMENT_TYPES,
  cnAnnouncementsCoverage,
  type CnAnnouncementsCoverage,
} from '@katanaview/market/wire/cn/premarket'
import type { TableRow } from './table-rows'

// 「今日重要提醒」件（ReminderList，#2745）的纯逻辑：读面板参数、按类别与搜索词筛、按时间排、按类别分组、读表头的覆盖范围。
// 交互参照复盘吧首页「今日重要提醒」（对齐表 Z98 记的口径：类别计数与分组、时间正序倒序、读取时刻、没查完的提示；只看口径，不看代码）。

/** 进提醒的类别（other 不进），次序是分组与药丸的次序。 */
export const REMINDER_TYPES = CN_ANNOUNCEMENT_TYPES.filter(
  (type): type is Exclude<(typeof CN_ANNOUNCEMENT_TYPES)[number], 'other'> => type !== 'other',
)
export type ReminderType = (typeof REMINDER_TYPES)[number]

export type ReminderOrder = 'desc' | 'asc'
/** 面板参数（/params，决策记录 0039：点一行换了联动品种、面板重建时还在）：选中的类别、搜索词、时间次序、分不分组。 */
export type ReminderParams = { kinds: readonly string[]; q: string; order: ReminderOrder; grouped: boolean }

export function reminderParams(value: unknown): ReminderParams {
  const params =
    typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  return {
    kinds: Array.isArray(params.kinds) ? params.kinds.filter((item): item is string => typeof item === 'string') : [],
    q: typeof params.q === 'string' ? params.q : '',
    order: params.order === 'asc' ? 'asc' : 'desc',
    grouped: params.grouped === true,
  }
}

/** 比对用的写法：全角半角统一（NFKC：输入法打出的全角数字、字母）、不分大小写。 */
const fold = (text: string) => text.normalize('NFKC').toLowerCase()

/**
 * 一行对不对得上搜索词：词按空白拆开，每个词都要在代码（600519 或 600519.XSHG）、简称、标题之一里出现；空的搜索词什么都对得上。
 * 代码只比前面的数字也行：用户打 6005 就找得到 600519.XSHG。
 */
export function matchesQuery(row: TableRow, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = fold(
    [row.symbol, row.name, row.title].map((value) => (typeof value === 'string' ? value : '')).join('\n'),
  )
  return words.every((word) => haystack.includes(word))
}

const timeOf = (row: TableRow) => (typeof row.time === 'number' && Number.isFinite(row.time) ? row.time : null)

/** 一节：分组时是一类（type），不分组时整张是一节（type 是 null）。 */
export type ReminderSection = { type: ReminderType | null; rows: TableRow[]; total: number }

/**
 * 要画的：先留进提醒的类别，再按选中的类别（不选是全部）与搜索词筛，按时间排（时刻相同的按原次序，没时刻的排最后），
 * 分组时按 REMINDER_TYPES 的次序一类一节（空的类不出节）。limit 是最多画几行（分组时各节合计，从前往后截），
 * 截掉的条数写进 hidden，不悄悄少（不变量：不悄悄截断）。
 */
export function reminderSections(
  rows: readonly TableRow[],
  params: ReminderParams,
  limit: number,
): { sections: ReminderSection[]; matched: number; hidden: number } {
  const picked = rows.filter(
    (row) =>
      REMINDER_TYPES.includes(row.type as ReminderType) &&
      (params.kinds.length === 0 || params.kinds.includes(row.type as string)) &&
      matchesQuery(row, params.q),
  )
  const sign = params.order === 'asc' ? 1 : -1
  const sorted = picked
    .map((row, index) => ({ row, index, time: timeOf(row) }))
    .sort((a, b) => {
      if (a.time === null || b.time === null) return a.time === b.time ? a.index - b.index : a.time === null ? 1 : -1
      return (a.time - b.time) * sign || a.index - b.index
    })
    .map((item) => item.row)
  const groups: { type: ReminderType | null; rows: TableRow[] }[] = params.grouped
    ? REMINDER_TYPES.map((type) => ({ type, rows: sorted.filter((row) => row.type === type) })).filter(
        (group) => group.rows.length > 0,
      )
    : [{ type: null, rows: sorted }]
  let left = limit
  const sections = groups.flatMap((group) => {
    if (left <= 0) return []
    const shown = group.rows.slice(0, left)
    left -= shown.length
    return [{ type: group.type, rows: shown, total: group.rows.length }]
  })
  return { sections, matched: sorted.length, hidden: Math.max(0, sorted.length - limit) }
}

/** 表头的覆盖范围与读取时刻（契约 wire/cn/premarket.ts）：线上来的数按 schema 校验，对不上当没有。 */
export function coverageOf(table: unknown): { coverage: CnAnnouncementsCoverage | null; readAt: number | null } {
  const head =
    typeof table === 'object' && table !== null ? (table as { coverage?: unknown; availableAt?: unknown }) : {}
  const parsed = cnAnnouncementsCoverage.safeParse(head.coverage)
  const readAt = typeof head.availableAt === 'number' && Number.isFinite(head.availableAt) ? head.availableAt : null
  return { coverage: parsed.success ? parsed.data : null, readAt }
}
