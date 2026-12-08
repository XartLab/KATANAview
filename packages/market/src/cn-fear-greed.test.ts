// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  FEAR_GREED_WINDOW,
  fearGreedBack,
  fearGreedBand,
  fearGreedSeries,
  midRankPercentile,
  type FearGreedInputRow,
} from './cn-fear-greed'

const DAY = 86_400_000
const dateOf = (at: number) => new Date(Date.UTC(2025, 0, 1) + at * DAY).toISOString().slice(0, 10)

/**
 * 金样例（手算）：60 天。最后一天（第 60 天）——
 * 上涨比例 1..60 递增，最后是 60：比它小 59 个 → (59 + 0.5) / 60 = 99.1667；
 * 百日新高 60..1 递减，最后是 1 → 0.5 / 60 = 0.8333；
 * 涨停减跌停每天都是 10 − 10 = 0 → 全相等 → 50；
 * 封板率偶数天 50、奇数天 80，最后一天（下标 59）是 80：比它小 30 个、相等 30 个 → (30 + 15) / 60 = 75；
 * 连板高度全缺 → 不进合成（当天没有数）；昨日涨停表现只有后 30 天有 → 样本不足（30 日）；
 * 成交额每天 100，量能从第 10 天才有（20 天里至少 10 天有数）→ 51 天 < 60 → 样本不足（51 日）。
 * 合成 = (99.1667 + 0.8333 + 50 + 75) / 4 = 56.25，中性档；贡献 = (分位 − 50) / 4。
 */
function golden(): FearGreedInputRow[] {
  return Array.from({ length: 60 }, (_, at) => ({
    date: dateOf(at),
    risingShare: at + 1,
    newHigh100: 60 - at,
    limitUp: 10,
    limitDown: 10,
    sealRate: at % 2 === 0 ? 50 : 80,
    maxStreak: null,
    prevLimitUpChange: at >= 30 ? at - 40 : null,
    amount: 100,
    missing: at === 59 ? 'no ladder archive' : null,
  }))
}

describe('恐贪指数（#2679）', () => {
  it('中位秩分位：相等的算一半', () => {
    expect(midRankPercentile(3, [1, 2, 3, 4])).toBeCloseTo(62.5)
    expect(midRankPercentile(5, [5, 5, 5, 5])).toBe(50)
  })

  it('金样例：分位、合成、贡献、缺数与样本不足', () => {
    const day = fearGreedSeries(golden()).at(-1)!
    const part = (key: string) => day.parts.find((item) => item.key === key)!
    expect(part('breadth').percentile).toBeCloseTo(99.1667, 3)
    expect(part('newHigh').percentile).toBeCloseTo(0.8333, 3)
    expect(part('netLimit').percentile).toBe(50)
    expect(part('sealRate').percentile).toBe(75)
    expect(part('streak')).toMatchObject({ percentile: null, gap: { kind: 'noData', note: 'no ladder archive' } })
    expect(part('premium')).toMatchObject({ percentile: null, raw: 19, gap: { kind: 'thinSample', sample: 30 } })
    expect(part('volume')).toMatchObject({ percentile: null, raw: 1, gap: { kind: 'thinSample', sample: 51 } })
    expect(day.score).toBeCloseTo(56.25, 6)
    expect(day.band).toBe(2)
    expect(day.included).toBe(4)
    expect(day.sample).toBe(60)
    expect(part('sealRate').contribution).toBeCloseTo(6.25)
    expect(part('newHigh').contribution).toBeCloseTo(-12.2917, 3)
    // 各项贡献之和 + 50 = 读数
    const sum = day.parts.reduce((total, item) => total + (item.contribution ?? 0), 0)
    expect(sum + 50).toBeCloseTo(day.score!, 9)
  })

  it('进合成的不到 4 个不出读数，不拿 0 或 50 充数', () => {
    const rows = golden().map((row) => ({ ...row, sealRate: null }))
    const day = fearGreedSeries(rows).at(-1)!
    expect(day.score).toBeNull()
    expect(day.band).toBeNull()
    expect(day.included).toBe(3)
    expect(day.parts.every((item) => item.contribution === null)).toBe(true)
  })

  it('PIT：选往日只用那天及以前的行，后面的行怎么变读数逐项不变', () => {
    const rows = golden()
    const future = Array.from({ length: 10 }, (_, at) => ({
      date: dateOf(60 + at),
      risingShare: 1000,
      newHigh100: -5,
      limitUp: 999,
      limitDown: 0,
      sealRate: 100,
      maxStreak: 9,
      prevLimitUpChange: 50,
      amount: 9999,
    }))
    const asOf = rows.at(-1)!.date
    const plain = fearGreedSeries(rows)
    const replay = fearGreedSeries([...future, ...rows], { asOf })
    expect(replay).toEqual(plain)
    expect(replay.at(-1)!.date).toBe(asOf)
  })

  it('校准窗口只看最近 250 个交易日', () => {
    const rows = Array.from({ length: 300 }, (_, at) => ({
      date: dateOf(at),
      risingShare: at,
      newHigh100: at,
      limitUp: at,
      limitDown: 0,
      sealRate: at,
    }))
    const day = fearGreedSeries(rows).at(-1)!
    expect(day.sample).toBe(FEAR_GREED_WINDOW)
    // 最后一天是窗口里最大的：(249 + 0.5) / 250
    expect(day.score).toBeCloseTo(99.8, 6)
  })

  it('走势默认 120 天，对照按交易日往回数', () => {
    const rows = Array.from({ length: 200 }, (_, at) => ({ date: dateOf(at), risingShare: at }))
    const series = fearGreedSeries(rows)
    expect(series).toHaveLength(120)
    expect(fearGreedBack(series, 5)?.date).toBe(dateOf(194))
    expect(fearGreedBack(series, 500)).toBeUndefined()
  })

  it('档位：各 20 分，100 落在最高档', () => {
    expect([0, 19.99, 20, 59.9, 60, 80, 100].map(fearGreedBand)).toEqual([0, 0, 1, 2, 3, 4, 4])
    expect(fearGreedBand(null)).toBeNull()
  })
})
