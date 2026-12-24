// SPDX-License-Identifier: AGPL-3.0-only
// 题材升温退潮的金样例（#3145）：cn-theme-trend.vectors.json 由 packages/market/scripts/cn_theme_trend_reference.py
// （照 cn-theme-trend.ts 文件头的口径另写的 Python 参考实现）读 cn-theme-trend-scenario.json 跑出；这里把同一份矩阵喂给 TS 实现，逐项对上。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_theme_trend_reference.py`，再 `pnpm exec vp check --fix` 那个 JSON，再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import { sortThemeTrends, THEME_TREND, themeTrends, themeTrendSummary, THEME_TREND_SORTS } from './cn-theme-trend'
import vectors from './cn-theme-trend.vectors.json'
import type { DatasetRow } from './wire/dataset'

const matrix = vectors.matrix as DatasetRow[]
const trends = themeTrends(matrix)

describe('题材升温退潮（金样例，Python 参考实现跑出）', () => {
  it('参考实现与 TS 用同一组门槛', () => expect(vectors.thresholds).toEqual(THEME_TREND))

  it.each(vectors.trends)('$theme', (expected) => {
    const actual = trends.find((trend) => trend.theme === expected.theme)!
    expect(actual.verdict).toBe(expected.verdict)
    expect(actual.cells).toEqual(expected.cells)
    expect(actual.today).toBe(expected.today)
    expect(actual.priorDays).toBe(expected.priorDays)
    expect(actual.total).toBe(expected.total)
    for (const key of ['prior', 'lift'] as const) {
      if (expected[key] === null) expect(actual[key]).toBeNull()
      else expect(actual[key]).toBeCloseTo(expected[key], 9)
    }
  })

  it.each(THEME_TREND_SORTS)('按 %s 排的次序', (by) => {
    expect(sortThemeTrends(trends, by).map((trend) => trend.theme)).toEqual(vectors.sorts[by])
  })

  it('读数与图下答案', () => {
    const summary = themeTrendSummary(trends)
    expect({
      themesToday: summary.themesToday,
      hottest: summary.hottest?.theme ?? null,
      counts: summary.counts,
      rising: summary.rising.map((trend) => trend.theme),
      fading: summary.fading.map((trend) => trend.theme),
      fresh: summary.fresh.map((trend) => trend.theme),
    }).toEqual(vectors.summary)
  })
})

describe('边界', () => {
  it('当日一列都没取到：当日题材数是 null，最热没有，全部判不了', () => {
    const summary = themeTrendSummary(themeTrends([{ theme: 'A', day1: 1, day2: 2, day3: 3, day4: 4, day5: null }]))
    expect(summary.themesToday).toBeNull()
    expect(summary.hottest).toBeNull()
    expect(summary.counts.unknown).toBe(1)
  })

  it('当日都是 0：有当日题材数（0），没有最热', () => {
    const summary = themeTrendSummary(themeTrends([{ theme: 'A', day1: 1, day2: 1, day3: 1, day4: 1, day5: 0 }]))
    expect(summary.themesToday).toBe(0)
    expect(summary.hottest).toBeNull()
  })

  it('没有题材名、负数与非数的格子不收（负数当没取到）', () => {
    const [trend] = themeTrends([
      { theme: '', day1: 1 },
      { theme: 'A', day1: -1, day2: 'x', day3: 2, day4: 2, day5: 6 },
    ])
    expect(trend!.cells).toEqual([null, null, 2, 2, 6])
    expect(trend!.verdict).toBe('rising')
  })
})
