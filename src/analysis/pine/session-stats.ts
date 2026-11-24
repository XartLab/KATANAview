// SPDX-License-Identifier: AGPL-3.0-only
import { SESSION_OUTCOMES, type SessionOutcome, type SessionStatsResult } from '@katanaview/pine-wasm'
import type { Bar } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { pineSessionStats } from './client'
import { barInterval } from './study'

// 时段统计（#2153，决策记录 0030 的分析工具）：一个问题在这些 K 线覆盖的交易日里发生的频率，每个数都带样本数与 95% 区间。
// 这是历史频率，不是预测：条件是看过数据才挑的话，会高估它找到的东西；表上写明。
// 算法在引擎包（上游 model/session_stats，独立实现了 LuxAlgo edge-stats 的问法），这里把六个问题各问一遍、整理成表。
// 「一天」：这一版所有市场都按 UTC 日历日分（美股的常规时段 9:30–16:00 分日引擎支持，但数据源还没标出哪些品种是美股，没接）。

/** 表里的一行：一个问题。数是小数（0.62 是 62%），没有答案的行数字是 null、note 写原因。 */
export type SessionRow = {
  outcome: SessionOutcome
  question: string
  /** 一天里符合问题条件的有几天（样本数）。 */
  n: number | null
  hits: number | null
  rate: number | null
  /** 95% Wilson 区间。 */
  low: number | null
  high: number | null
  /** 样本按时间分成较早与较晚两半各自的命中率；某一半不足 10 天是 null。 */
  older: number | null
  newer: number | null
  /** 较早与较晚两半的区间是否重叠（重叠说明两半的差别可能只是偶然）。 */
  agree: boolean | null
  /** 引擎的说明或没有答案的原因；没有是空串。 */
  note: string
}

export const questionText = (outcome: SessionOutcome): string => {
  switch (outcome) {
    case 'gap_fill':
      return t`缺口当天被回补`
    case 'day_up':
      return t`当天收阳`
    case 'prior_high_break':
      return t`突破前一日最高价`
    case 'prior_low_break':
      return t`跌破前一日最低价`
    case 'first_bar_high_break':
      return t`后面的 K 线突破第一根的最高价`
    case 'first_bar_low_break':
      return t`后面的 K 线跌破第一根的最低价`
  }
}

const reasonText = (reason: Extract<SessionStatsResult, { ok: false }>['reason']): string => {
  switch (reason) {
    case 'no_bars':
      return t`还没有 K 线`
    case 'too_coarse':
      return t`要小时线或日线`
    case 'needs_intraday':
      return t`这个问题要小时线，日线答不了`
    case 'unknown_outcome':
    case 'bad_filter':
      return t`请求不对`
  }
}

const noteText = (note: 'boundary_open' | 'no_gaps'): string =>
  note === 'boundary_open' ? t`小时线：一天的开盘用第一根的开盘价，股票可能是盘前价` : t`这个市场全天交易，几乎没有缺口`

/** 一个问题的回答 → 表里的一行。 */
export function sessionRow(outcome: SessionOutcome, result: SessionStatsResult): SessionRow {
  const question = questionText(outcome)
  if (!result.ok)
    return {
      outcome,
      question,
      n: null,
      hits: null,
      rate: null,
      low: null,
      high: null,
      older: null,
      newer: null,
      agree: null,
      note: reasonText(result.reason),
    }
  const { estimate, stability } = result
  return {
    outcome,
    question,
    n: estimate.n,
    hits: estimate.hits,
    rate: estimate.proportion,
    low: estimate.interval?.[0] ?? null,
    high: estimate.interval?.[1] ?? null,
    older: stability?.older.proportion ?? null,
    newer: stability?.newer.proportion ?? null,
    agree: stability?.agree ?? null,
    note: result.notes.map(noteText).join(' / '),
  }
}

/** 这段 K 线上六个问题各问一遍；K 线是复制一份给 Worker 的（调用方的不动）。出错（Worker 起不来、超时）抛出。 */
export async function sessionStatsRows(bars: readonly Bar[]): Promise<SessionRow[]> {
  const barMs = barInterval(bars)
  const rows: SessionRow[] = []
  for (const outcome of SESSION_OUTCOMES) {
    const packed = new Float64Array(bars.length * 6)
    bars.forEach((bar, index) => packed.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], index * 6))
    const answer = await pineSessionStats({ bars: packed, barMs, usStock: false, outcome })
    if (!answer.ok) throw new Error(answer.error)
    rows.push(sessionRow(outcome, answer.stats))
  }
  return rows
}
