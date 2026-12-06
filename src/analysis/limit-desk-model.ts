// SPDX-License-Identifier: AGPL-3.0-only
import { deskAxisPosition } from '@katanaview/market/cn-limit-desk'

// 题材涨停件（LimitDeskView、TurnoverForecastView）的画法计算：密度档、横轴刻度、同题材同色、预测成交按游标取行。纯函数，口径在市场包 cn-limit-desk.ts。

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
 * - roomy：名字一栏 + 条头上方写「N板」，行高 22、条高 7；
 * - compact（< 520px）：名字栏变窄（超长名字截成「…」），行高 18、条高 5；
 * - thin（< 360px）：名字栏与条头字都让位（悬停看），行高 12、条高 4。
 * 依据：名字栏 6.5em ≈ 78px（--text-caption 11px 下 6 个汉字），条区至少要 280px 才看得出 245 个交易分钟里 15 分钟一格的差别（推导：280 / 245 × 15 ≈ 17px）。
 */
export type Density = 'roomy' | 'compact' | 'thin'
export const densityOf = (width: number): Density => (width < 360 ? 'thin' : width < 520 ? 'compact' : 'roomy')

export const DENSITY = {
  roomy: { row: 22, bar: 7, label: 84 },
  compact: { row: 18, bar: 5, label: 64 },
  thin: { row: 12, bar: 4, label: 0 },
} as const satisfies Record<Density, { row: number; bar: number; label: number }>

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
