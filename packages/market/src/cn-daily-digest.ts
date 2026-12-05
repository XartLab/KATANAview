// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from './wire/dataset.ts'
import { CN_DIGEST_THEMES } from './wire/cn/digest.ts'

// 每日数据汇总 cn.dailyDigest 的合成（#2681，字段与口径在 wire/cn/digest.ts）：真实源（服务的 daily-digest.ts）与模拟源（sim/cn-digest.ts）跑同一份。
// 输入是情绪走势 cn.sentimentHistory 的行（多给终点前一天，算「较前日」），加每天的派生（百日新低、三大指数、温度、题材）；纯函数，不取数。
// PIT：只出终点及以前的日子；终点之后的输入行（不该有，有也）丢掉，不拿来算任何一列。

/** 一天的派生：取不到的写 null 并在 missing 里写原因（由调用方给，原样拼进这一行的 missing）。 */
export type CnDigestExtras = {
  newLow100: number | null
  /** 上证、深证成指、创业板指当天收盘涨跌幅（%）；那天没有指数的数是 null。 */
  indices: { sh: number | null; sz: number | null; cyb: number | null } | null
  emotionScore: number | null
  /** 当天的 cn.themes 行（已按涨停只数排好）；那天没有题材的数是 null。 */
  themes: readonly DatasetRow[] | null
  /** 这一天派生缺了什么、为什么（给人看的原话）。 */
  missing: readonly string[]
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/**
 * 合成：history 是情绪走势的行（从早到晚，可以多给终点前的日子），end 是终点日，days 是要几行。extras 按日期给派生，没给的那天派生几列是 null。
 * 返回到 end 为止（含）的最后 days 行，从早到晚。
 */
export function cnDailyDigestRows(
  history: readonly DatasetRow[],
  extras: ReadonlyMap<string, CnDigestExtras>,
  end: string,
  days: number,
): DatasetRow[] {
  const upTo = history.filter((row) => typeof row.date === 'string' && row.date <= end)
  const out: DatasetRow[] = []
  for (let index = 0; index < upTo.length; index++) {
    const row = upTo[index]!
    const date = row.date as string
    const before = index > 0 ? upTo[index - 1] : undefined
    const limitUp = num(row.limitUp)
    const broken = num(row.broken)
    const amount = num(row.amount)
    const previous = num(before?.amount)
    const extra = extras.get(date)
    const missing: string[] = []
    if (typeof row.missing === 'string' && row.missing) missing.push(row.missing)
    if (extra) missing.push(...extra.missing)
    else missing.push('no derived columns for this day')
    const themes = extra?.themes ?? []
    const digest: DatasetRow = {
      date,
      rising: num(row.rising),
      unchanged: num(row.unchanged),
      falling: num(row.falling),
      limitUp,
      limitDown: num(row.limitDown),
      broken,
      brokenRate:
        limitUp !== null && broken !== null && limitUp + broken > 0 ? round((broken / (limitUp + broken)) * 100) : null,
      sealRate: num(row.sealRate),
      maxStreak: num(row.maxStreak),
      prevLimitUpChange: num(row.prevLimitUpChange),
      amount,
      amountChange: amount !== null && previous !== null && previous > 0 ? round((amount / previous - 1) * 100) : null,
      newHigh100: num(row.newHigh100),
      newLow100: extra?.newLow100 ?? null,
      shChange: extra?.indices?.sh ?? null,
      szChange: extra?.indices?.sz ?? null,
      cybChange: extra?.indices?.cyb ?? null,
      emotionScore: extra?.emotionScore ?? null,
      missing: missing.length > 0 ? missing.join('; ') : null,
    }
    for (let k = 0; k < CN_DIGEST_THEMES; k++) {
      const theme = themes[k]
      digest[`theme${k + 1}`] = typeof theme?.theme === 'string' && theme.theme ? theme.theme : null
      digest[`theme${k + 1}Count`] = theme ? num(theme.count) : null
    }
    out.push(digest)
  }
  return out.slice(Math.max(0, out.length - days))
}
