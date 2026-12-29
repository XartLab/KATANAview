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
  type EmotionTuning,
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

const tuningOf = (value: object): EmotionTuning => {
  const tuning = parseTuning(JSON.stringify(value))
  if (!tuning) throw new Error('口径应当能读懂')
  return tuning
}

// 界面上可调的口径（#2670）：维度权重与档位线，照 TSP merge_config / _normalize_thresholds。
describe('自定义口径（维度权重与档位线）', () => {
  it.each(vectors)('出厂口径从六个维度分重算，跟服务算的总分逐位一致：$score', ({ metrics, score, level }) => {
    const values = Object.fromEntries(emotionScore(metrics).dimensions.map((item) => [item.key, item.value]))
    expect(tunedScore(values, factoryTuning())).toEqual({ score, level, missing: [] })
  })

  it('改权重：按权重加权平均；只看「投机」时总分就是投机分', () => {
    const values = { index: 20, profit: 40, money: 60, speculation: 90, resilience: 30, mainline: 50 }
    const only = tuningOf({ weights: { index: 0, profit: 0, money: 0, resilience: 0, mainline: 0 } })
    expect(tunedScore(values, only).score).toBe(90)
    const double = tuningOf({ weights: { speculation: 2 } })
    // (20 + 40 + 60 + 90 × 2 + 30 + 50) / 7 = 54.29 → 54
    expect(tunedScore(values, double).score).toBe(54)
    expect(tunedScore(values, factoryTuning()).score).toBe(48)
  })

  it('六维缺一个就不给总分，把缺的那维权重设为 0 也一样（#2670 第 4 点）', () => {
    const values = { index: 20, profit: 40, money: null, speculation: 90, resilience: 30, mainline: 50 }
    expect(tunedScore(values, factoryTuning())).toEqual({ score: null, level: null, missing: ['money'] })
    const noMoney = tuningOf({ weights: { money: 0 } })
    expect(tunedScore(values, noMoney)).toEqual({ score: null, level: null, missing: ['money'] })
    const onlySpeculation = tuningOf({ weights: { index: 0, profit: 0, money: 0, resilience: 0, mainline: 0 } })
    expect(tunedScore({ speculation: 90 }, onlySpeculation)).toEqual({
      score: null,
      level: null,
      missing: ['index', 'profit', 'money', 'resilience', 'mainline'],
    })
  })

  it('权重全为 0 按等权平均', () => {
    const values = { index: 20, profit: 40, money: 60, speculation: 90, resilience: 30, mainline: 50 }
    const zero = { index: 0, profit: 0, money: 0, speculation: 0, resilience: 0, mainline: 0 }
    expect(tunedScore(values, tuningOf({ weights: zero })).score).toBe(48)
  })

  it('档位线：夹到 0–100、按降序重排（TSP _normalize_thresholds）', () => {
    expect(normalizeThresholds({ strong: 40, warm: 80, neutral: 120, cold: -5 })).toEqual({
      strong: 100,
      warm: 80,
      neutral: 40,
      cold: 0,
    })
    const tuning = tuningOf({ thresholds: { strong: 60 } })
    expect(
      tunedScore({ index: 62, profit: 62, money: 62, speculation: 62, resilience: 62, mainline: 62 }, tuning).level,
    ).toBe('strong')
  })

  it('空串是出厂口径；只给一部分时其余用出厂值', () => {
    expect(parseTuning('')).toEqual(factoryTuning())
    expect(parseTuning('{}')).toEqual(factoryTuning())
    expect(isFactoryTuning(tuningOf({ weights: { index: 1.5 } }))).toBe(false)
  })

  it.each([
    '{oops',
    'null',
    '[]',
    '5',
    '{"weight":{"index":2}}',
    '{"weights":null}',
    '{"weights":[1]}',
    '{"weights":{"index":-1}}',
    '{"weights":{"index":"2"}}',
    '{"weights":{"index":1e999}}',
    '{"weights":{"nope":3}}',
    '{"thresholds":{"strong":"x"}}',
    '{"thresholds":{"hot":80}}',
  ])('读不懂的口径 %s 是 null，不冒充出厂口径', (text) => {
    expect(parseTuning(text)).toBeNull()
  })
})
