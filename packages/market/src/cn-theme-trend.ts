// SPDX-License-Identifier: AGPL-3.0-only
// 题材升温退潮（#3145）：题材轮动矩阵 cn.themeMatrix（题材 × 最近 5 个交易日的涨停只数，wire/cn/themes.ts）每行判一个走向。纯函数，面板与测试共用。
//
// 思路参照 TSP（tick-stock-panel）backend/app/services/concept_rotation_analyzer.py 的 _compute_rotation_signals
// （提交 56a0b78，2026-12-25 读，只看思路、不搬代码）：它拿概念的涨幅排名矩阵，比最早一天与最新一天的名次，分出主线、新晋、退潮。
// 我们的矩阵格子是涨停只数（不是名次），而且某天可能没取到（格子是 null，不当 0），所以口径改成：
//
// - 当日 = 最右一天（day5）；基准 = 前 4 日里取到了的那几天的平均只数（取到的天数记 priorDays）；升温幅度 lift = 当日 − 基准。
//   用 4 日均值不用前 1 日：题材的涨停只数逐日跳得厉害（一只票的涨停原因能挂好几个题材），只比前 1 日几乎每个题材天天翻向；
//   4 日正好是矩阵里看得见的另外 4 列，用户能用眼睛核对。
// - 判不了（unknown）：当日没取到，或前 4 日取到的不到 MIN_PRIOR_DAYS 天（基准只有一天时退回成「比前 1 日」，口径就变了）。
// - 新晋（new）：当日 ≥ MIN_TODAY，且前 4 日取到的每一天都是 0（TSP 的「新晋」是名次从后面跃进前列；只数矩阵里就是「之前没有、今天有」）。
// - 升温（rising）：当日 ≥ MIN_TODAY，lift ≥ MIN_DELTA，且当日 ≥ 基准 × RATIO。
// - 退潮（fading）：基准 ≥ MIN_TODAY，−lift ≥ MIN_DELTA，且当日 × RATIO ≤ 基准（与升温对称；TSP 的「退潮」是从前列滑出去）。
// - 其余是持平（flat）。
//
// 门槛（THEME_TREND），都是待定的起步值，没有实测；测量票 #3154（回看真实题材矩阵的分布与次日命中率再定），起步理由见 #3145 的实现决定评论：
// - MIN_TODAY = 2：只有 1 只涨停的题材多半是那一只票的原因串里顺带挂上的，不算一个题材在动。
// - MIN_DELTA = 2：只数是小整数，1 只的进出是噪声；2 是大于单只噪声的最小整数。
// - RATIO = 1.5：只有绝对差会把 10→12 这种大题材的小波动也判成升温，所以再加一道相对门槛；取 1.5 只因为它是 MIN_TODAY=2、
//   MIN_DELTA=2 下最小的那种升温（2→4 是 2 倍）都能过、而 10→12（1.2 倍）过不了的一个整半数，具体值待 #3154 量。
// - MIN_PRIOR_DAYS = 2：基准至少两天，理由见上。

import type { DatasetCell, DatasetRow } from './wire/dataset'

/** 判定的门槛，口径与依据见文件头（都是待定的起步值，测量票 #3154）。 */
export const THEME_TREND = { MIN_TODAY: 2, MIN_DELTA: 2, RATIO: 1.5, MIN_PRIOR_DAYS: 2 } as const

/** 升温 / 持平 / 退潮 / 新晋；判不了是 unknown（当日没取到、或基准天数不够）。 */
export type ThemeVerdict = 'new' | 'rising' | 'flat' | 'fading' | 'unknown'

export type ThemeTrend = {
  theme: string
  /** 旧到新的只数，取不到的天是 null。 */
  cells: (number | null)[]
  /** 当日只数（最右一天），没取到是 null。 */
  today: number | null
  /** 基准：前几日里取到的天的平均只数；一天都没取到是 null。 */
  prior: number | null
  /** 前几日里取到了几天。 */
  priorDays: number
  /** 升温幅度：当日 − 基准；当日或基准缺一个就是 null。 */
  lift: number | null
  /** 取到的几天合计。 */
  total: number
  verdict: ThemeVerdict
}

const countOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) && cell >= 0 ? cell : null

/** 一行只数（旧到新，最后一天是当日）判走向。 */
export function themeTrend(theme: string, cells: readonly (number | null)[]): ThemeTrend {
  const today = cells.length > 0 ? (cells[cells.length - 1] ?? null) : null
  const before = cells.slice(0, -1).filter((cell): cell is number => cell !== null)
  const priorDays = before.length
  const prior = priorDays > 0 ? before.reduce((sum, cell) => sum + cell, 0) / priorDays : null
  const lift = today !== null && prior !== null ? today - prior : null
  const total = cells.reduce<number>((sum, cell) => sum + (cell ?? 0), 0)
  const { MIN_TODAY, MIN_DELTA, RATIO, MIN_PRIOR_DAYS } = THEME_TREND
  let verdict: ThemeVerdict = 'flat'
  if (today === null || prior === null || lift === null || priorDays < MIN_PRIOR_DAYS) verdict = 'unknown'
  else if (today >= MIN_TODAY && before.every((cell) => cell === 0)) verdict = 'new'
  else if (today >= MIN_TODAY && lift >= MIN_DELTA && today >= prior * RATIO) verdict = 'rising'
  else if (prior >= MIN_TODAY && -lift >= MIN_DELTA && today * RATIO <= prior) verdict = 'fading'
  return { theme, cells: [...cells], today, prior, priorDays, lift, total, verdict }
}

/** cn.themeMatrix 的行（theme、day1…dayN）→ 每个题材的走向，次序同输入。days 是矩阵有几天（默认 5）。 */
export function themeTrends(rows: readonly DatasetRow[], days = 5): ThemeTrend[] {
  return rows.flatMap((row) => {
    const theme = typeof row.theme === 'string' ? row.theme : ''
    if (theme === '') return []
    return [
      themeTrend(
        theme,
        Array.from({ length: days }, (_, index) => countOf(row[`day${index + 1}`])),
      ),
    ]
  })
}

/** 排序口径：当日只数 / 取到的几天合计 / 升温幅度。 */
export const THEME_TREND_SORTS = ['today', 'total', 'lift'] as const
export type ThemeTrendSort = (typeof THEME_TREND_SORTS)[number]

/** 按码点比，不用 localeCompare：顺序不随运行环境的区域设置变（同 cn-themes.ts）。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
/** 大的在前，null 排最后。 */
const desc = (a: number | null, b: number | null): number =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a

/**
 * 排序：当日（当日 → 合计 → 题材名）、合计（合计 → 当日 → 题材名）、升温幅度（幅度 → 当日 → 题材名）。
 * 缺的值排最后；最后都按题材名，同一份输入出同一个顺序。
 */
export function sortThemeTrends(trends: readonly ThemeTrend[], by: ThemeTrendSort): ThemeTrend[] {
  const keys: Record<ThemeTrendSort, (t: ThemeTrend) => (number | null)[]> = {
    today: (t) => [t.today, t.total],
    total: (t) => [t.total, t.today],
    lift: (t) => [t.lift, t.today],
  }
  const key = keys[by]
  return [...trends].sort((a, b) => {
    const x = key(a)
    const y = key(b)
    for (let i = 0; i < x.length; i += 1) {
      const order = desc(x[i] ?? null, y[i] ?? null)
      if (order !== 0) return order
    }
    return compareText(a.theme, b.theme)
  })
}

export type ThemeTrendSummary = {
  /** 当日有涨停的题材数；当日一格都没取到是 null。 */
  themesToday: number | null
  /** 当日只数最多的题材（同数按合计、题材名）；当日没有涨停是 null。 */
  hottest: ThemeTrend | null
  counts: Record<ThemeVerdict, number>
  /** 升温最快的几个（按幅度从大到小，不含新晋）。 */
  rising: ThemeTrend[]
  /** 退潮最快的几个（按幅度从小到大）。 */
  fading: ThemeTrend[]
  /** 今日新晋（按当日只数从多到少）。 */
  fresh: ThemeTrend[]
}

/** 图上方读数与图下答案用的汇总；limit 是每份答案最多几条。 */
export function themeTrendSummary(trends: readonly ThemeTrend[], limit = 3): ThemeTrendSummary {
  const counts: Record<ThemeVerdict, number> = { new: 0, rising: 0, flat: 0, fading: 0, unknown: 0 }
  for (const trend of trends) counts[trend.verdict] += 1
  const known = trends.filter((trend) => trend.today !== null)
  const byToday = sortThemeTrends(known, 'today')
  const byLift = sortThemeTrends(trends, 'lift')
  return {
    themesToday: known.length === 0 ? null : known.filter((trend) => (trend.today ?? 0) > 0).length,
    hottest: byToday[0] && (byToday[0].today ?? 0) > 0 ? byToday[0] : null,
    counts,
    rising: byLift.filter((trend) => trend.verdict === 'rising').slice(0, limit),
    fading: byLift
      .filter((trend) => trend.verdict === 'fading')
      .reverse()
      .slice(0, limit),
    fresh: byToday.filter((trend) => trend.verdict === 'new').slice(0, limit),
  }
}
