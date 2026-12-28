// SPDX-License-Identifier: AGPL-3.0-only
//
// 短线情绪与市场情绪（#2423，标准定义在 wire/cn/short-term.ts）。纯函数。
// 口径出处：通达信金融终端在线说明书 7-3「短线情绪」（https://www.tdx.com.cn/products/helpfile/tdxw/index.html，2026-11-27 读）。
// 说明书原文写了的：
// - 短线情绪 = 昨天大涨的股票今天的平均涨跌幅，每天换样本；分全部、主板、创业板、科创板四种；
//   分界：大于 1% 活跃，-2% 到 1% 震荡，-4% 到 -2% 低迷，小于 -4% 大跌。
// - 大肉：主板当日涨幅大于 9%，且（收盘 − 最低）÷ 最低大于 9%；创业板、科创板两个阈值都是 15%。
// - 大面：主板当日跌幅小于 -9%，且（收盘 − 最高）÷ 最高小于 -9%；创业板、科创板是 -15%。
// - 压力高度：最近一次最高板断板时的板位（统计最近一个月）。
// 说明书没写、我们补的（都标待定）：
// - 「大涨」的门槛：昨天涨幅不低于 BIG_RISE（7%，待定）。
// - 「最高板断板」的判法：前一天涨停池里最高连板数是 H，今天涨停池里没有一只到 H + 1 板，就算 H 板位断板；压力高度取窗口里最近一次的 H。
// - 北交所说明书没提，不进任何一组。
// 说明书没写 BIG_RISE 与「最近一个月」是几个交易日（我们取 MOOD_WINDOW 个交易日，待定），开着测量票 #2427。

export type MoodBoard = 'main' | 'chinext' | 'star' | 'bse'

/** 「昨天大涨」的门槛（%）：待定，见文件头。 */
export const BIG_RISE = 7
/** 压力高度往回看几个交易日（「最近一个月」约 21 个交易日，待定）。 */
export const MOOD_WINDOW = 21
export type Mood = 'active' | 'swing' | 'low' | 'crash'

/** 短线情绪的档（说明书 7-3 的分界）。 */
export function moodOf(average: number | null): Mood | null {
  if (average === null) return null
  if (average > 1) return 'active'
  if (average >= -2) return 'swing'
  if (average >= -4) return 'low'
  return 'crash'
}

/** 一只票一天的行：board 是它的板块，prevChange 是前一天的涨跌幅（%），其余是今天的价。缺的是 null。 */
export type MoodRow = {
  board: MoodBoard | null
  prevChange: number | null
  change: number | null
  high: number | null
  low: number | null
  close: number | null
}

const mean = (values: readonly number[]) =>
  values.length > 0 ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100 : null

export type DayMood = {
  bigRiseCount: number
  bigRiseAvg: number | null
  bigRiseAvgMain: number | null
  bigRiseAvgChinext: number | null
  bigRiseAvgStar: number | null
  bigMeat: number
  bigFace: number
}

/** 一天的短线情绪与大肉、大面只数。 */
export function dayMood(rows: readonly MoodRow[]): DayMood {
  const big = rows.filter(
    (row): row is MoodRow & { change: number; prevChange: number } =>
      row.board !== null &&
      row.board !== 'bse' &&
      row.change !== null &&
      row.prevChange !== null &&
      row.prevChange >= BIG_RISE,
  )
  const of = (board?: MoodBoard) =>
    mean(big.filter((row) => board === undefined || row.board === board).map((row) => row.change))
  let bigMeat = 0
  let bigFace = 0
  for (const row of rows) {
    if (row.board === null || row.board === 'bse' || row.change === null || row.close === null) continue
    const limit = row.board === 'main' ? 9 : 15
    if (row.low !== null && row.low > 0 && row.change > limit && ((row.close - row.low) / row.low) * 100 > limit)
      bigMeat++
    if (row.high !== null && row.high > 0 && row.change < -limit && ((row.close - row.high) / row.high) * 100 < -limit)
      bigFace++
  }
  return {
    bigRiseCount: big.length,
    bigRiseAvg: of(),
    bigRiseAvgMain: of('main'),
    bigRiseAvgChinext: of('chinext'),
    bigRiseAvgStar: of('star'),
    bigMeat,
    bigFace,
  }
}

/**
 * 压力高度：days 是从早到晚的涨停池（缺存档的日子 limitUp 是 null，不判）。对每一天，前一天也有池时：前一天最高连板数 H（H ≥ 2 才算，首板不叫断板），
 * 今天没有一只到 H + 1 板就是 H 板位断板。返回最近一次断板的日子与板位；窗口里一次都没有是 null。
 * 连板数缺失（null）不当 0：那一对日子判不了时，更早的断板也不能再算「最近一次」，一并作废。
 */
export function pressureHeight(
  days: readonly { date: string; streaks: readonly (number | null)[] | null }[],
): { date: string; height: number } | null {
  let found: { date: string; height: number } | null = null
  for (let i = 1; i < days.length; i++) {
    const before = days[i - 1]!.streaks
    const today = days[i]!.streaks
    if (!before || !today || before.length === 0) continue
    const height = Math.max(...before.map((streak) => streak ?? 0))
    if (before.includes(null)) found = null
    else if (height >= 2 && !today.some((streak) => streak !== null && streak >= height + 1))
      found = today.includes(null) ? null : { date: days[i]!.date, height }
  }
  return found
}
