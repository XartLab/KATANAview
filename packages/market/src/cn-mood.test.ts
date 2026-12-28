// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dayMood, moodOf, pressureHeight, type MoodRow } from './cn-mood'

describe('短线情绪的档（说明书 7-3 的分界）', () => {
  it('大于 1% 活跃；-2% 到 1% 震荡；-4% 到 -2% 低迷；小于 -4% 大跌；没有样本是 null', () => {
    expect([1.01, 1, -2, -2.01, -4, -4.01].map(moodOf)).toEqual(['active', 'swing', 'swing', 'low', 'low', 'crash'])
    expect(moodOf(null)).toBeNull()
  })
})

const row = (over: Partial<MoodRow>): MoodRow => ({
  board: 'main',
  prevChange: 0,
  change: 0,
  high: 10,
  low: 10,
  close: 10,
  ...over,
})

describe('一天的短线情绪与大肉、大面', () => {
  it('昨天涨幅不低于 7% 的是样本，按板块分别求今天的平均涨跌幅；北交所与没有板块的不进', () => {
    const mood = dayMood([
      row({ prevChange: 10, change: 4 }),
      row({ prevChange: 8, change: -2 }),
      row({ board: 'chinext', prevChange: 20, change: 1 }),
      row({ board: 'star', prevChange: 7, change: -3 }),
      row({ board: 'bse', prevChange: 30, change: 30 }),
      row({ board: null, prevChange: 30, change: 30 }),
      row({ prevChange: 6.9, change: 50 }),
    ])
    expect(mood).toMatchObject({
      bigRiseCount: 4,
      bigRiseAvgMain: 1,
      bigRiseAvgChinext: 1,
      bigRiseAvgStar: -3,
    })
    expect(mood.bigRiseAvg).toBeCloseTo(0, 5)
  })

  it('大肉：涨幅与（收盘 − 最低）÷ 最低都要超过阈值，主板 9%、创业板与科创板 15%', () => {
    const mood = dayMood([
      row({ change: 9.5, low: 10, close: 11 }), // 主板，11/10 − 1 = 10%：大肉
      row({ change: 9.5, low: 10.5, close: 11 }), // 主板，收盘离最低只有 4.8%：不算
      row({ board: 'chinext', change: 12, low: 10, close: 11.6 }), // 创业板没到 15%：不算
      row({ board: 'chinext', change: 16, low: 10, close: 11.6 }), // 16% 且离最低 16%：大肉
      row({ board: 'star', change: 20, low: 10, close: 12 }), // 科创板 20%：大肉
    ])
    expect(mood.bigMeat).toBe(3)
  })

  it('大面：跌幅与（收盘 − 最高）÷ 最高都要低于 −阈值', () => {
    const mood = dayMood([
      row({ change: -9.5, high: 10, close: 8.9 }), // 主板，收盘比最高低 11%：大面
      row({ change: -9.5, high: 9.2, close: 8.9 }), // 收盘离最高只有 3.3%：不算
      row({ board: 'star', change: -16, high: 10, close: 8.3 }), // 科创板，−17%：大面
      row({ board: 'chinext', change: -10, high: 10, close: 8.9 }), // 创业板没到 −15%：不算
    ])
    expect(mood.bigFace).toBe(2)
  })
})

describe('压力高度', () => {
  const d = (date: string, streaks: (number | null)[] | null) => ({ date, streaks })
  it('前一天最高板 H（≥ 2）今天没有到 H + 1 的，算 H 板位断板；取窗口里最近一次', () => {
    const found = pressureHeight([
      d('2026-11-02', [1, 2, 5]),
      d('2026-11-03', [1, 3]), // 5 板断了（今天最高 3）
      d('2026-11-04', [1, 2, 4]), // 3 板接成 4 板：没断
      d('2026-11-05', [1, 2]), // 4 板断了
    ])
    expect(found).toEqual({ date: '2026-11-05', height: 4 })
  })

  it('首板（高度 1）不叫断板；缺涨停池存档的日子不判；一次都没有是 null', () => {
    expect(pressureHeight([d('a', [1, 1]), d('b', [1])])).toBeNull()
    expect(pressureHeight([d('a', [3]), d('b', null), d('c', [1])])).toBeNull()
    expect(pressureHeight([d('a', [3]), d('b', [4])])).toBeNull()
  })

  it('连板数缺失不当 0：判不了就不报断板，之前的断板也不再算最近一次', () => {
    expect(pressureHeight([d('a', [3]), d('b', [null])])).toBeNull()
    expect(pressureHeight([d('a', [3, null]), d('b', [1])])).toBeNull()
    expect(pressureHeight([d('a', [5]), d('b', [3]), d('c', [null])])).toBeNull()
    // 已知的那只接上了 H + 1 板：缺的那只不影响结论
    expect(pressureHeight([d('a', [5]), d('b', [3]), d('c', [4, null])])).toEqual({ date: 'b', height: 5 })
    expect(pressureHeight([d('a', [3]), d('b', [null, 4])])).toBeNull()
    // 缺数之后又有判得了的断板
    expect(pressureHeight([d('a', [null]), d('b', [2]), d('c', [1])])).toEqual({ date: 'c', height: 2 })
  })
})
