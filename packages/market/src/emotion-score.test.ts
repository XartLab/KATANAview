// SPDX-License-Identifier: AGPL-3.0-only
// 情绪分和 TSP 原实现逐位一致（#631）。emotion-score.vectors.json 是用 TSP 的 backend/app/services/emotion_score.py
// （shy3130/tick-stock-panel，2026-10-23 的默认分支）在 Python 3 里对四组指标跑 compute() 得到的，档位名换成了英文键。
import { describe, expect, it } from 'vite-plus/test'
import {
  emotionScore,
  factoryTuning,
  isFactoryTuning,
  normalizeThresholds,
  parseTuning,
  pyRound,
  scoreOf,
  tunedScore,
} from './emotion-score'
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

// 界面上可调的口径（#2670）：维度权重与档位线，照 TSP merge_config / _normalize_thresholds。
describe('自定义口径（维度权重与档位线）', () => {
  it.each(vectors)('出厂口径从六个维度分重算，跟服务算的总分逐位一致：$score', ({ metrics, score, level }) => {
    const values = Object.fromEntries(emotionScore(metrics).dimensions.map((item) => [item.key, item.value]))
    expect(tunedScore(values, factoryTuning())).toEqual({ score, level, missing: [] })
  })

  it('改权重：按权重加权平均；只看「投机」时总分就是投机分', () => {
    const values = { index: 20, profit: 40, money: 60, speculation: 90, resilience: 30, mainline: 50 }
    const only = parseTuning(JSON.stringify({ weights: { index: 0, profit: 0, money: 0, resilience: 0, mainline: 0 } }))
    expect(tunedScore(values, only).score).toBe(90)
    const double = parseTuning(JSON.stringify({ weights: { speculation: 2 } }))
    // (20 + 40 + 60 + 90 × 2 + 30 + 50) / 7 = 54.29 → 54
    expect(tunedScore(values, double).score).toBe(54)
    expect(tunedScore(values, factoryTuning()).score).toBe(48)
  })

  it('权重为正的维度缺数不给总分；权重为 0 的缺数不影响', () => {
    const values = { index: 20, profit: 40, money: null, speculation: 90, resilience: 30, mainline: 50 }
    expect(tunedScore(values, factoryTuning())).toEqual({ score: null, level: null, missing: ['money'] })
    const noMoney = parseTuning(JSON.stringify({ weights: { money: 0 } }))
    // (20 + 40 + 90 + 30 + 50) / 5 = 46
    expect(tunedScore(values, noMoney)).toEqual({ score: 46, level: 'neutral', missing: [] })
  })

  it('档位线：夹到 0–100、按降序重排（TSP _normalize_thresholds），坏值取 50', () => {
    expect(normalizeThresholds({ strong: 40, warm: 80, neutral: 120, cold: -5 })).toEqual({
      strong: 100,
      warm: 80,
      neutral: 40,
      cold: 0,
    })
    expect(normalizeThresholds({ strong: 'x', warm: 55, neutral: 45, cold: 30 })).toEqual({
      strong: 55,
      warm: 50,
      neutral: 45,
      cold: 30,
    })
    const tuning = parseTuning(JSON.stringify({ thresholds: { strong: 60 } }))
    expect(
      tunedScore({ index: 62, profit: 62, money: 62, speculation: 62, resilience: 62, mainline: 62 }, tuning).level,
    ).toBe('strong')
  })

  it('坏的文字、负权重、多出来的维度都退回出厂值；跟出厂一样就认作出厂', () => {
    expect(parseTuning('{oops')).toEqual(factoryTuning())
    expect(parseTuning('')).toEqual(factoryTuning())
    const odd = parseTuning(JSON.stringify({ weights: { index: -1, nope: 3, profit: 'x' } }))
    expect(odd.weights).toEqual(factoryTuning().weights)
    expect(isFactoryTuning(odd)).toBe(true)
    expect(isFactoryTuning(parseTuning(JSON.stringify({ weights: { index: 1.5 } })))).toBe(false)
  })
})
