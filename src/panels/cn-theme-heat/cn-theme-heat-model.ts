// SPDX-License-Identifier: AGPL-3.0-only
import { localClock } from '@katanaview/market/rules'
import { themeMatrixDays } from '@katanaview/market/cn-themes'
import type { ThemeTrend, ThemeVerdict } from '@katanaview/market/cn-theme-trend'
import type { ThemeHeatRow } from '@katana-ui/react/quant'

// 题材升温退潮面板（#3145）的应用侧纯函数：矩阵的 5 个交易日、只数变化的写法、成员拆分、喂给 ThemeHeatMatrix 的行。
// 判定口径在市场包 cn-theme-trend.ts（纯函数与金样例），这里只管怎么写给人看。

/** 矩阵这 5 天（旧到新）：数据集不带日期，按它的 asOf 在北京时间是哪天，再按 A 股休市日历往前数（同服务端 themeMatrixDays）。 */
export function matrixDays(asOf: number): string[] {
  return themeMatrixDays(localClock(asOf, 'Asia/Shanghai').date)
}

/** 列头：'2026-09-30' → '09-30'。 */
export const dayLabel = (date: string): string => date.slice(5)

/** 只数写法：整数原样，基准是平均数时保留一位（2.3）；没有写「—」。 */
export function countText(value: number | null): string {
  if (value === null) return '—'
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** 只数变化「基准→当日」（如 2→7、2.3→7）；判不了的写「—」。 */
export const changeText = (trend: ThemeTrend): string =>
  trend.prior === null || trend.today === null ? '—' : `${countText(trend.prior)}→${countText(trend.today)}`

const MINUS = '\u2212'
/** 升温幅度带符号：+4.7 / −2 / 0。 */
export function liftText(lift: number | null): string {
  if (lift === null) return '—'
  const body = countText(Math.abs(lift))
  return lift > 0 ? `+${body}` : lift < 0 ? `${MINUS}${body}` : body
}

/** 记号与走势末点的颜色：升温、新晋给涨色，退潮给跌色，持平与判不了不给（跟「红涨绿跌 / 绿涨红跌」设置走的是 CSS 的 --pnl-up / --pnl-down）。 */
export const verdictTone = (verdict: ThemeVerdict): 'up' | 'down' | undefined =>
  verdict === 'rising' || verdict === 'new' ? 'up' : verdict === 'fading' ? 'down' : undefined

/** cn.themes 的成员列是顿号连起来的名字（最多 6 个，cn-themes.ts 的 THEME_MEMBER_LIMIT）。 */
export function membersOf(text: unknown): string[] {
  if (typeof text !== 'string') return []
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数据里的顿号分隔符，不是界面文案
  return text.split('、').filter((name) => name.trim() !== '')
}

/** 当日这一题材在 cn.themes 里的那一行：龙头、成员、只数、最高板。 */
export type ThemeMembers = {
  count: number | null
  maxStreak: number | null
  leader: string | null
  leaderSymbol: string | null
  members: string[]
}

export function themeMembers(rows: readonly Record<string, unknown>[], theme: string): ThemeMembers | null {
  const row = rows.find((item) => item.theme === theme)
  if (!row) return null
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
  return {
    count: num(row.count),
    maxStreak: num(row.maxStreak),
    leader: text(row.leader),
    leaderSymbol: text(row.leaderSymbol),
    members: membersOf(row.members),
  }
}

/** 喂给 ThemeHeatMatrix 的行：id 与名字都是题材名（数据集里题材名就是键），没取到的天是 null（件不着色、不写字）。 */
export const heatRows = (trends: readonly ThemeTrend[]): ThemeHeatRow[] =>
  trends.map((trend) => ({
    id: trend.theme,
    name: trend.theme,
    cells: trend.cells.map((count) => (count === null ? null : { count })),
  }))
