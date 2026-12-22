// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import {
  recapClosed,
  recapPeriodBase,
  recapTableDate,
  recapPeriodClocks,
  type RecapPeriod,
  type RecapPeriodId,
  type RecapPoint,
} from '@katanaview/market/cn-recap-periods'

// 复盘四段条（#2977）的画法数据：一段的分钟窗口（起点那一点 + 自己的分钟，缺的是 null、不插值）、涨跌幅的文字与涨跌色。纯函数，界面文字在 recap-periods-text.ts。

/** 四段条并排的三个指数（次序就是条的次序）：上证、深证成指、创业板指，同 cn.intraday 不写品种时给的前三个。 */
export const RECAP_INDICES = ['000001.XSHG', '399001.XSHE', '399006.XSHE'] as const

export type PeriodWindow = {
  clocks: string[]
  /** 每一分钟相对昨收的涨跌幅；缺的（或还没到的）是 null。 */
  values: (number | null)[]
  prices: (number | null)[]
}

/** 一段的分钟窗口：起点那一点（开盘段没有）加这一段自己的分钟，一分钟一格；午休不在里面（下午从 11:30 直接接 13:00）。 */
export function periodWindow(points: readonly RecapPoint[], id: RecapPeriodId): PeriodWindow {
  const byClock = new Map<string, RecapPoint>()
  for (const point of points)
    if (typeof point.changePercent === 'number' && Number.isFinite(point.changePercent)) byClock.set(point.clock, point)
  const base = recapPeriodBase(id)
  const clocks = [...(base ? [base] : []), ...recapPeriodClocks(id)]
  return {
    clocks,
    values: clocks.map((clock) => byClock.get(clock)?.changePercent ?? null),
    prices: clocks.map((clock) => byClock.get(clock)?.price ?? null),
  }
}

const MINUS = '−'

/** 百分点写成「+0.25%」：先按两位取整再定正负与颜色（0.004 写「0.00%」、不上色，不出现带涨色的 +0.00%）。 */
export function percentText(value: number | null, signed = true): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (value === null || !Number.isFinite(value)) return { text: '—', tone: 'flat' }
  const rounded = Math.round(value * 100) / 100
  const body = `${Math.abs(rounded).toFixed(2)}%`
  if (!signed) return { text: body, tone: 'flat' }
  if (rounded > 0) return { text: `+${body}`, tone: 'up' }
  if (rounded < 0) return { text: `${MINUS}${body}`, tone: 'down' }
  return { text: body, tone: 'flat' }
}

/** 成交占比写成整数百分比（「30%」）；不到 1% 写「<1%」。 */
export function shareText(share: number | null): string | null {
  if (share === null || !Number.isFinite(share)) return null
  const percent = Math.round(share * 100)
  return percent < 1 && share > 0 ? '<1%' : `${percent}%`
}

/** 段里有读数（能展开看明细）：有段首与段尾。 */
export const hasReading = (period: RecapPeriod): boolean => period.start !== null && period.end !== null

/**
 * 取到一张 cn.intraday 之后还要不要按刷新周期再取：看**这张表**是哪一天、那天收没收盘，不看复盘格的日子。
 * 盘中打开昨天的复盘时，复盘的日子早就收了盘，可分时给的是今天、还在走（Codex 在 #2980 指出：原来按复盘日子判，取一次就停，
 * 15:05 复盘切到今天时还画着早上那一份）。没有行（还没开盘或上游空着）也再取。
 */
export function intradayStillMoving(rows: readonly DatasetRow[], now: number): boolean {
  const date = recapTableDate(rows)
  return date === null || !recapClosed(date, now)
}
