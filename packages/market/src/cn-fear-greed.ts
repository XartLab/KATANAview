// SPDX-License-Identifier: AGPL-3.0-only
//
// A 股恐贪指数（#2679，对齐表复盘吧 Z23 / Z65）：几个情绪成分各自对自己过去一年的历史取分位，等权合成 0–100。
// 做法参考 CNN Fear & Greed（七个成分各自对自身历史标准化、等权平均、五档；只读口径，没有抄它的代码与文字）。
// 跟 CNN 不同的两处是我们定的：一是用分位（中位秩）而不是偏离均值的倍数——涨停家数、连板高度这类偏态、有界的量用分位更稳，
// 不用假设正态；二是成分换成 A 股的：涨停减跌停、封板率、连板高度、昨日涨停今日表现这几项 CNN 没有，A 股情绪最灵敏的就是它们。
// 输入只用逐日的情绪走势 cn.sentimentHistory（wire/cn/history.ts）的行。纯函数，不带 DOM 与 Node。
//
// 缺数照实断开：哪天哪个成分没有数，它不进那天的合成，并写原因；不拿 0 或 50 充数。
// PIT：某一天的读数只用那一天及以前的行（滚动窗口）；fearGreedSeries 还会先丢掉 asOf 以后的行。

/** 成分的键，界面按键翻名字。 */
export type FearGreedKey = 'breadth' | 'netLimit' | 'sealRate' | 'streak' | 'premium' | 'volume' | 'newHigh'

/** 一个交易日的情绪走势行里本模块读到的几列（cn.sentimentHistory 的列名）；缺的列当 null。 */
export type FearGreedInputRow = {
  date: string
  limitUp?: number | null
  limitDown?: number | null
  sealRate?: number | null
  maxStreak?: number | null
  prevLimitUpChange?: number | null
  risingShare?: number | null
  amount?: number | null
  newHigh100?: number | null
  missing?: string | null
}

/**
 * 校准窗口：每个成分对「到那天为止最近 250 个交易日」里有数的日子取分位。
 * 依据：推导——A 股一年约 243 个交易日（2025 年 243 天），取 250 与 RPS 250 同口径；服务端日线存档只回到约 260 个交易日（sentiment-history.ts），
 * 再长也取不到。待定：测量票 #2680 比较 120 / 250 的差。
 */
export const FEAR_GREED_WINDOW = 250
/** 有数的日子不到 60 天的成分不进合成。依据：待定，起始值（约一个季度），测量票 #2680。 */
export const FEAR_GREED_MIN_SAMPLE = 60
/** 进合成的成分里样本最少的不到 200 天，读数旁标「校准样本不足」。依据：推导——250 的 80%，允许存档缺几天；待定，测量票 #2680。 */
export const FEAR_GREED_FULL_SAMPLE = 200
/** 进合成的成分少于 4 个不出读数。依据：推导——七个成分里过半。 */
export const FEAR_GREED_MIN_PARTS = 4
/** 量能 = 当天成交额 ÷ 近 20 个交易日（含当天）有数日子的均额；20 天里有数的不到 10 天不算。依据：20 日 ≈ 一个月的交易日，常用的均量窗口；10 = 一半，待定，测量票 #2680。 */
export const FEAR_GREED_VOLUME_DAYS = 20
export const FEAR_GREED_VOLUME_MIN = 10
/** 走势画多少个交易日。依据：推导——半年（约 120 个交易日）；最老那天要 250 天窗口加量能的 20 天：120 + 250 − 1 + 19 = 388，不超过数据集的上限 400。 */
export const FEAR_GREED_TREND_DAYS = 120
/** 取情绪走势的天数：数据集上限（wire/cn/history.ts 的 days ≤ 400）。 */
export const FEAR_GREED_FETCH_DAYS = 400
/** 对照：昨日、一周前、一月前各往回几个交易日。依据：一周 5 个交易日，一月约 21 个交易日（250 ÷ 12）。 */
export const FEAR_GREED_LOOKBACK = { day: 1, week: 5, month: 21 } as const

/**
 * 五档：极度恐慌 / 恐慌 / 中性 / 贪婪 / 极度贪婪，各 20 分（0–20 是 0 档，80–100 是 4 档，100 落在 4 档）。
 * 依据：待定——成分是分位，等宽五档是起点；等权平均会往 50 收，极端档可能偏少，测量票 #2680 用存档统计各档天数占比再定。
 */
export const FEAR_GREED_BANDS = [20, 40, 60, 80] as const
export type FearGreedBand = 0 | 1 | 2 | 3 | 4

export function fearGreedBand(score: number | null): FearGreedBand | null {
  if (score === null || !Number.isFinite(score)) return null
  return FEAR_GREED_BANDS.filter((edge) => score >= edge).length as FearGreedBand
}

/** 成分的次序就是界面上的次序：先宽度与量能（全市场），再涨停那几项（短线情绪）。 */
export const FEAR_GREED_KEYS: readonly FearGreedKey[] = [
  'breadth',
  'volume',
  'newHigh',
  'netLimit',
  'sealRate',
  'streak',
  'premium',
]

/** 原始值是什么单位：percent 是百分数（62.5 就是 62.5%），ratio 是倍数，count 是家数或板数。 */
export const FEAR_GREED_UNITS: Record<FearGreedKey, 'percent' | 'ratio' | 'count'> = {
  breadth: 'percent',
  volume: 'ratio',
  newHigh: 'count',
  netLimit: 'count',
  sealRate: 'percent',
  streak: 'count',
  premium: 'percent',
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 每天每个成分的原始值（越大越贪婪）；算不了是 null。 */
export function fearGreedRaw(rows: readonly FearGreedInputRow[]): Record<FearGreedKey, (number | null)[]> {
  const amount = rows.map((row) => num(row.amount))
  const volume = rows.map((_, at) => {
    const today = amount[at] ?? null
    if (today === null) return null
    const window = amount.slice(Math.max(0, at - FEAR_GREED_VOLUME_DAYS + 1), at + 1).filter((v) => v !== null)
    if (window.length < FEAR_GREED_VOLUME_MIN) return null
    const mean = window.reduce((sum, v) => sum + v, 0) / window.length
    return mean > 0 ? today / mean : null
  })
  return {
    breadth: rows.map((row) => num(row.risingShare)),
    volume,
    newHigh: rows.map((row) => num(row.newHigh100)),
    netLimit: rows.map((row) => {
      const up = num(row.limitUp)
      const down = num(row.limitDown)
      return up === null || down === null ? null : up - down
    }),
    sealRate: rows.map((row) => num(row.sealRate)),
    streak: rows.map((row) => num(row.maxStreak)),
    premium: rows.map((row) => num(row.prevLimitUpChange)),
  }
}

/** 中位秩分位（0–100）：比它小的个数加相等个数的一半，除以样本数。样本里含它自己。 */
export function midRankPercentile(value: number, sample: readonly number[]): number {
  let below = 0
  let equal = 0
  for (const v of sample) {
    if (v < value) below++
    else if (v === value) equal++
  }
  return ((below + equal / 2) / sample.length) * 100
}

/** 成分为什么没进合成：当天没有数（带那天的 missing 原文）、或校准样本不足（n 日）。 */
export type FearGreedGap = { kind: 'noData'; note: string | null } | { kind: 'thinSample'; sample: number }

export type FearGreedPart = {
  key: FearGreedKey
  raw: number | null
  /** 在自身历史里的分位 0–100；没进合成是 null。 */
  percentile: number | null
  /** 对合成的贡献（分）：(分位 − 50) ÷ 进合成的个数；各项之和 + 50 = 读数。没进合成或没读数是 null。 */
  contribution: number | null
  /** 校准用了多少天（窗口里有数的日子）。 */
  sample: number
  gap: FearGreedGap | null
}

export type FearGreedDay = {
  date: string
  /** 0–100；进合成的成分不够是 null。 */
  score: number | null
  band: FearGreedBand | null
  parts: FearGreedPart[]
  /** 进合成的成分里最少的样本天数；不到 FEAR_GREED_FULL_SAMPLE 时界面标「校准样本不足」。没读数时是 null。 */
  sample: number | null
  /** 没读数时：进合成的有几个（少于 FEAR_GREED_MIN_PARTS）。 */
  included: number
}

function dayAt(
  rows: readonly FearGreedInputRow[],
  raw: Record<FearGreedKey, (number | null)[]>,
  at: number,
): FearGreedDay {
  const from = Math.max(0, at - FEAR_GREED_WINDOW + 1)
  const parts: FearGreedPart[] = FEAR_GREED_KEYS.map((key) => {
    const value = raw[key][at] ?? null
    const sample = raw[key].slice(from, at + 1).filter((v): v is number => v !== null)
    if (value === null)
      return {
        key,
        raw: null,
        percentile: null,
        contribution: null,
        sample: sample.length,
        gap: { kind: 'noData', note: rows[at]?.missing ?? null },
      }
    if (sample.length < FEAR_GREED_MIN_SAMPLE)
      return {
        key,
        raw: value,
        percentile: null,
        contribution: null,
        sample: sample.length,
        gap: { kind: 'thinSample', sample: sample.length },
      }
    return {
      key,
      raw: value,
      percentile: midRankPercentile(value, sample),
      contribution: null,
      sample: sample.length,
      gap: null,
    }
  })
  const used = parts.filter((part) => part.percentile !== null)
  if (used.length < FEAR_GREED_MIN_PARTS)
    return { date: rows[at]!.date, score: null, band: null, parts, sample: null, included: used.length }
  const score = used.reduce((sum, part) => sum + part.percentile!, 0) / used.length
  for (const part of used) part.contribution = (part.percentile! - 50) / used.length
  return {
    date: rows[at]!.date,
    score,
    band: fearGreedBand(score),
    parts,
    sample: Math.min(...used.map((part) => part.sample)),
    included: used.length,
  }
}

/**
 * 逐日的恐贪读数：从早到晚，最后 days 个交易日（默认 FEAR_GREED_TREND_DAYS）。rows 是情绪走势的行（从早到晚，一个交易日一行；缺数的日子行照样在）；
 * asOf 给了就先丢掉那天以后的行（复盘往日时不看到将来），最后一个读数就是 asOf 那天（或它之前最近的一行）。
 */
export function fearGreedSeries(
  rows: readonly FearGreedInputRow[],
  options: { asOf?: string | null; days?: number } = {},
): FearGreedDay[] {
  const { asOf, days = FEAR_GREED_TREND_DAYS } = options
  const kept = [...rows]
    .filter((row) => typeof row.date === 'string' && (!asOf || row.date <= asOf))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const raw = fearGreedRaw(kept)
  const out: FearGreedDay[] = []
  for (let at = Math.max(0, kept.length - days); at < kept.length; at++) out.push(dayAt(kept, raw, at))
  return out
}

/** 往回 back 个交易日的那一天（在 series 里按行数往回数）；不够长是 undefined。 */
export const fearGreedBack = (series: readonly FearGreedDay[], back: number): FearGreedDay | undefined =>
  series[series.length - 1 - back]
