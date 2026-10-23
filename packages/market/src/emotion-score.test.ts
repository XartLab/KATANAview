// SPDX-License-Identifier: AGPL-3.0-only
// 情绪分和 TSP 原实现逐位一致（#631）。emotion-score.vectors.json 是用 TSP 的 backend/app/services/emotion_score.py
// （shy3130/tick-stock-panel，2026-10-23 的默认分支）在 Python 3 里对四组指标跑 compute() 得到的，档位名换成了英文键。
import { describe, expect, it } from 'vite-plus/test'
import { emotionScore, pyRound, scoreOf } from './emotion-score'
import vectors from './emotion-score.vectors.json'

describe('情绪分（照搬 TSP emotion_score）', () => {
  it.each(vectors)('和原实现一致：总分 $score、档位 $level', ({ metrics, score, level, dimensions }) => {
    const result = emotionScore(metrics)
    expect(result.score).toBe(score)
    expect(result.level).toBe(level)
    expect(Object.fromEntries(result.dimensions.map((item) => [item.key, item.value]))).toEqual(dimensions)
  })

  it('取整照 Python：逢 .5 取偶；区间外夹到 0..100，缺数取中性', () => {
    expect([pyRound(0.5), pyRound(1.5), pyRound(2.5), pyRound(2.4999)]).toEqual([0, 2, 2, 2])
    expect(scoreOf(200, 0, 100)).toBe(100)
    expect(scoreOf(null, 0, 100)).toBe(50)
  })

  it('子项全缺数的维度报在 missing 里，不让「缺数」看起来像「中性」', () => {
    const result = emotionScore({ limit_up: 47, seal_rate: 62.5, max_boards: 5, tier2_count: 9 })
    expect(result.missing).toEqual(['index', 'profit', 'money', 'resilience', 'mainline'])
    expect(emotionScore(vectors[1].metrics).missing).toEqual([])
  })
})
