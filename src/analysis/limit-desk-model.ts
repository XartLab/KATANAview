// SPDX-License-Identifier: AGPL-3.0-only
import { charsOf, deskAxisPosition } from './limit-desk-data'
import type { Problem } from '../i18n/problem'
import { plainText, type Stale } from './format'
import { tableData } from './table-rows'

// 题材涨停件（LimitDeskView、TurnoverForecastView）的画法计算：密度档、横轴刻度、同题材同色、预测成交按游标取行。纯函数；归并在 limit-desk-data.ts，预测成交在 data-engine。

/** 同题材同色的 8 色：KatanaUI 的七个系列色加琥珀（tokens.css，2026-12-06 读）；其余与「其他」用 --series-other（灰）。 */
export const THEME_PALETTE: readonly string[] = [
  'var(--series-1)',
  'var(--series-2)',
  'var(--series-3)',
  'var(--series-4)',
  'var(--series-5)',
  'var(--series-6)',
  'var(--series-7)',
  'var(--signal-amber)',
]
export const OTHER_COLOR = 'var(--series-other)'

export const themeColor = (index: number | undefined): string =>
  index === undefined ? OTHER_COLOR : (THEME_PALETTE[index] ?? OTHER_COLOR)

/**
 * 瀑布图的密度：看图区多宽。
 * - roomy：左边名字一栏，条头上方写「N板」，行高 22、条高 7；
 * - compact（< 520px）与 thin（< 360px）：不留名字栏（条区要宽），名字改写在条头上方一行小字，后跟「N板」；名字超过 nameChars + 1 个字截成「模拟沪…」，
 *   读屏名与悬停小卡有全名。compact 行高 20、条高 5，thin 行高 18、条高 3（小字 --text-micro 约 10px 加条与间隙）。
 * 依据：名字栏 6.5em ≈ 78px（--text-caption 11px 下 6 个汉字），条区至少要 280px 才看得出 245 个交易分钟里 15 分钟一格的差别（推导：280 / 245 × 15 ≈ 17px）；
 * 截断字数：A 股简称多是 4 个字，带 *ST 或长名到 6–8 个，compact 留 6 个、thin 留 4 个（约 40px，330px 宽的格里条头字占不到条区的七分之一，推导）。
 */
export type Density = 'roomy' | 'compact' | 'thin'
export const densityOf = (width: number): Density => (width < 360 ? 'thin' : width < 520 ? 'compact' : 'roomy')

export const DENSITY = {
  roomy: { row: 22, bar: 7, label: 84, nameChars: 0 },
  compact: { row: 20, bar: 5, label: 0, nameChars: 6 },
  thin: { row: 18, bar: 3, label: 0, nameChars: 4 },
} as const satisfies Record<Density, { row: number; bar: number; label: number; nameChars: number }>

/** 条头字估宽（px）：--text-micro 下一个汉字约 10px、数字与字母约 6px；用来判断条头字往右写会不会出界（出界就往左写）。 */
export const headWidth = (text: string): number =>
  charsOf(text).reduce((sum, char) => sum + (char.charCodeAt(0) <= 0xff ? 6 : 10), 0)

/** 那一天北京时间 HH:MM 的毫秒（time 落在的那一天）。 */
const clockOn = (time: number, hh: number, mm: number) => {
  const day = Math.floor((time + 8 * 3_600_000) / 86_400_000) * 86_400_000 - 8 * 3_600_000
  return day + (hh * 60 + mm) * 60_000
}

/** 横轴刻度：宽的半小时一格，中等的约一小时一格，窄的只标开盘与收盘；11:30 与 13:00 是同一个位置，画成接缝（fold），不写字。 */
const TICKS: Record<Density, readonly (readonly [number, number])[]> = {
  roomy: [
    [9, 30],
    [10, 0],
    [10, 30],
    [11, 0],
    [13, 30],
    [14, 0],
    [14, 30],
    [15, 0],
  ],
  compact: [
    [9, 30],
    [10, 30],
    [14, 0],
    [15, 0],
  ],
  thin: [
    [9, 30],
    [15, 0],
  ],
}

export function axisTicks(day: number, density: Density): { position: number; label: string; fold?: true }[] {
  const ticks = TICKS[density].map(([hh, mm]) => ({
    position: deskAxisPosition(clockOn(day, hh, mm)),
    label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
  }))
  return [...ticks, { position: deskAxisPosition(clockOn(day, 11, 30)), label: '11:30', fold: true as const }].sort(
    (a, b) => a.position - b.position,
  )
}

/** 预测成交的一行（cn.turnoverProjection）。 */
export type ProjectionRow = {
  time: number
  clock: string
  cumAmount: number | null
  ratio: number | null
  projected: number | null
  profileDays: number | null
  status: string
  prevTotal: number | null
}

/** 游标落在哪一行：不晚于游标的最后一行；没有游标是最后一行；游标早于第一行是第一行。 */
export function rowAt(rows: readonly ProjectionRow[], cursor: number | null): ProjectionRow | null {
  if (rows.length === 0) return null
  if (cursor === null) return rows[rows.length - 1]!
  let found = rows[0]!
  for (const row of rows) if (row.time <= cursor) found = row
  return found
}

/** 几张表里第一张停住的（刷新失败、query 留着上一次的行并带 stale，决策记录 0037）；都没停是 null。题材涨停件四张表合起来画，任一张停住都要写出来。 */
export const staleOfTables = (tables: readonly ({ stale: Stale | null } | null)[]): Stale | null =>
  tables.find((table) => table?.stale)?.stale ?? null

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 预测成交件的属性：cn.turnoverProjection 的行、取不到的原因、停更状态（预测表或情绪表任一停住），昨日涨停今日表现取 cn.sentiment 第一行。
 * 停更不能丢（#2741 Codex P2）：丢了件会把旧数当此刻的读数。
 */
export function forecastPropsOf(
  rowsValue: unknown,
  sentimentValue: unknown,
): {
  rows: ProjectionRow[]
  reason: string | Problem | null
  stale: Stale | null
  prevChange: number | null
  prevRedRate: number | null
} {
  const data = tableData(rowsValue)
  const sentiment = sentimentValue === undefined ? null : tableData(sentimentValue)
  const first = sentiment?.rows[0]
  const rows = data.rows.flatMap((row): ProjectionRow[] => {
    const time = num(row.time)
    return time === null
      ? []
      : [
          {
            time,
            clock: plainText(row.clock),
            cumAmount: num(row.cumAmount),
            ratio: num(row.ratio),
            projected: num(row.projected),
            profileDays: num(row.profileDays),
            status: plainText(row.status),
            prevTotal: num(row.prevTotal),
          },
        ]
  })
  return {
    rows,
    reason: data.reason,
    stale: staleOfTables([data, sentiment]),
    prevChange: num(first?.prevLimitUpChange),
    prevRedRate: num(first?.prevLimitUpRedRate),
  }
}
