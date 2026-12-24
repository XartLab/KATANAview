// SPDX-License-Identifier: AGPL-3.0-only
import { limitPrices } from './rules'

// 几天几板（#3004，复盘吧 Z107 池子明细的「几天几板」列）：截至某个交易日（含），这一轮行情里涨停了几次、这一轮从第一个涨停起过了几个交易日。
// 写成「N 天 M 板」；M = N 就是 N 连板。和连板数（cn-limit-streak.ts）分开：连板数断一天就清零，几天几板断一天还在同一轮里。
//
// 口径（2026-12-23 定，理由写在 #3004 的评论里）：
// - 哪天算涨停照 TSP 的判定（tick-stock-panel 2fcd397，MIT，backend/app/indicators/pipeline.py:914-958 与 backend/app/price_limits.py，2026-12-23 读）：
//   收盘 ≥ 涨停价 − 半个价位；涨停价由前收与当天的涨跌幅（主板 10%、ST 5%、创业板与科创板 20%、北交所 30%，按日期生效，见 rules-cn.ts）算；
//   当天不设涨跌幅（新股窗口）、前收或收盘缺失不算涨停。代码用本包的 limitPrices，不搬 TSP 的代码。
// - 停牌照 TSP：TSP 算连板前先滤掉停牌日（pipeline.py:1067 的 filter_halt_days），所以停牌日不断板、也不计入天数。
//   这里停牌日在序列里标 halted（或干脆不放进序列），那一天出 null，状态原样留到复牌。复牌第一天的前收照用停牌前最后一个收盘。
// - 一轮怎么断：两次涨停之间最多隔 ROUND_GAP 个没涨停的交易日（不算停牌日），再多就是新的一轮。TSP 没有几天几板；这个间隔是我们定的，
//   依据是东方财富涨停复盘里的写法都能这样解释（「深桑达 9 天 5 板」2026-06-24、「金螳螂 11 天 9 板」2026-05-06：
//   隔一天一板、断一天反包），找不到交易所或数据商写明的规则，标「待核对」。
// - 天数不设上限：#3004 对齐卡原写「上限 10」，东方财富实例里有 11 天，设上限会把这类票写错，所以不设。
// 参考实现（Python，照同一口径另写一份）在 packages/market/scripts/cn_limit_window_reference.py，它跑出 cn-limit-window.vectors.json，单测逐项对上。

/** 两次涨停之间最多隔几个没涨停的交易日还算同一轮。依据见文件头（东方财富「N 天 M 板」实例），待核对。 */
export const ROUND_GAP = 1

/** 一个交易日的日线。 */
export type LimitDay = {
  /** 收盘价（不复权）；缺失是 null。 */
  close: number | null
  /** 当天的涨跌幅（百分数）；null 是当天不设涨跌幅（新股窗口）。 */
  percent: number | null
  /** 数据源给的前收参考价（除权除息日是除权参考价）；不给、null 或不大于 0 时用上一个没停牌那天的收盘。 */
  prevClose?: number | null
  /** 停牌：这天不算断板，也不计入天数。 */
  halted?: boolean
}

/** 一轮的读数：days 是这一轮从第一个涨停到这一天（含）的交易日数（不含停牌日），boards 是其中涨停的天数。 */
export type LimitWindow = { days: number; boards: number }

/** 逐日判涨停：停牌日是 null，其余是 true / false。 */
export function limitUpDays(days: readonly LimitDay[], tickSize: number): (boolean | null)[] {
  const tolerance = tickSize / 2
  let lastClose: number | null = null
  return days.map((day) => {
    if (day.halted) return null
    const given = day.prevClose ?? null
    const prev = given !== null && given > 0 ? given : lastClose
    const close = day.close
    lastClose = close !== null && close > 0 ? close : null
    if (close === null || !(close > 0) || prev === null || !(prev > 0)) return false
    const limits = limitPrices({ priceLimitPercent: day.percent }, prev, tickSize)
    return limits !== null && close >= limits.up - tolerance
  })
}

/**
 * 逐日的几天几板：这一天还在某一轮里（这一天涨停，或离上一次涨停隔着的没涨停交易日不超过 gap 个）就给 { days, boards }，
 * 不在任何一轮里、或这天停牌，是 null。
 */
export function limitUpWindows(days: readonly LimitDay[], tickSize: number, gap = ROUND_GAP): (LimitWindow | null)[] {
  let current: LimitWindow | null = null
  let missed = 0
  return limitUpDays(days, tickSize).map((up) => {
    if (up === null) return null
    if (up) {
      current = current ? { days: current.days + 1, boards: current.boards + 1 } : { days: 1, boards: 1 }
      missed = 0
      return current
    }
    if (!current) return null
    missed += 1
    if (missed > gap) {
      current = null
      return null
    }
    current = { days: current.days + 1, boards: current.boards }
    return current
  })
}

/**
 * 昨天的读数接到今天：今天涨停是多一天多一板；今天没涨停，还在同一轮里是多一天、板数不变，断了是 null。
 * 给涨停池之外的行用（昨天涨停、今天炸板 / 跌停 / 没涨停的票，上游只有昨天的「几天几板」）。
 * missedBefore 是昨天之前已经连着几天没涨停（昨天涨停时是 0）。
 */
export function nextWindow(
  yesterday: LimitWindow | null,
  upToday: boolean,
  missedBefore = 0,
  gap = ROUND_GAP,
): LimitWindow | null {
  if (upToday) return yesterday ? { days: yesterday.days + 1, boards: yesterday.boards + 1 } : { days: 1, boards: 1 }
  if (!yesterday || missedBefore + 1 > gap) return null
  return { days: yesterday.days + 1, boards: yesterday.boards }
}

/** 排序值：板数多的在前，同板数天数少的在前（3 连板强过 5 天 3 板）；null 是 undefined（排在最后）。 */
export const windowSortKey = (window: LimitWindow | null): number | undefined =>
  window === null ? undefined : window.boards * 1000 + (999 - Math.min(999, window.days))
