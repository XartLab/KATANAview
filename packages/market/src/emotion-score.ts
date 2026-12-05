// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// 情绪评分：维度、子项、区间、权重与档位，照搬 tick-stock-panel（shy3130/tick-stock-panel，backend/app/services/emotion_score.py，
// 2026-10-23 读）改写成 TS。原许可证：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 区间、权重和档位阈值是 TSP 的出厂口径（它自己写的是「复现历史硬编码口径」，没有更早的出处），这里原样保留，做成参数，
// 不当成我们的结论；用户可以整份换掉（EmotionConfig）。和原实现逐位一致：取整照 Python 的 round（逢 .5 取偶）。
// 改动：档位用英文键（strong / warm / neutral / cold / frozen），界面自己翻；维度与子项的 label 去掉（界面的事）。
// 原实现缺数的维度取中性 50；这里另外报出哪些维度缺数（missing），调用方据此决定给不给总分，不让「缺数」看起来像「中性」。

export type EmotionTerm = { key: string; weight: number; low: number; high: number }
export type EmotionDimension = { weight: number; terms: EmotionTerm[]; invert?: boolean }
export type EmotionLevel = 'strong' | 'warm' | 'neutral' | 'cold' | 'frozen'
export type EmotionConfig = {
  dimensions: Record<string, EmotionDimension>
  thresholds: Record<Exclude<EmotionLevel, 'frozen'>, number>
}

export const EMOTION_NEUTRAL = 50

const dim = (terms: [string, number, number, number][], invert = false): EmotionDimension => ({
  weight: 1,
  terms: terms.map(([key, weight, low, high]) => ({ key, weight, low, high })),
  ...(invert ? { invert } : {}),
})

/** TSP 的出厂口径（emotion_score.py 的 _default_config），维度顺序就是雷达图顶点顺序。 */
export const TSP_EMOTION_CONFIG: EmotionConfig = {
  dimensions: {
    index: dim([['avg_index_pct', 1.0, -2.5, 2.5]]),
    profit: dim([
      ['up_pct', 0.45, 20, 80],
      ['avg_pct', 0.25, -0.02, 0.02],
      ['median_pct', 0.2, -0.02, 0.02],
      ['strong_diff_pct', 0.1, -8, 8],
    ]),
    money: dim([
      ['avg_vol_ratio', 0.7, 0.6, 1.8],
      ['high_vol_pct', 0.3, 2, 12],
    ]),
    speculation: dim([
      ['limit_up', 0.25, 5, 90],
      ['seal_rate', 0.35, 30, 85],
      ['max_boards', 0.25, 1, 8],
      ['tier2_count', 0.15, 0, 30],
    ]),
    // 抗跌是逆向维度：下跌越多分越低。
    resilience: dim(
      [
        ['down_pct', 0.55, 20, 80],
        ['strong_down_pct', 0.45, 1, 12],
      ],
      true,
    ),
    mainline: dim([
      ['mainline_avg', 0.65, -0.005, 0.03],
      ['mainline_cover_pct', 0.35, 1, 12],
    ]),
  },
  thresholds: { strong: 70, warm: 55, neutral: 45, cold: 30 },
}

/** Python 的 round(x)：逢 .5 取偶。 */
export function pyRound(value: number): number {
  const floor = Math.floor(value)
  const diff = value - floor
  if (diff > 0.5) return floor + 1
  if (diff < 0.5) return floor
  return floor % 2 === 0 ? floor : floor + 1
}

const finite = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** 指标 → 0..100（原 score_of）。区间无效或值缺取中性。 */
export function scoreOf(value: number | null | undefined, low: number, high: number): number {
  if (high <= low || !finite(value)) return EMOTION_NEUTRAL
  return Math.max(0, Math.min(100, pyRound(((value - low) / (high - low)) * 100)))
}

export type Metrics = Readonly<Record<string, number | null | undefined>>

/** 一个维度 → 0..100（原 dimension_value）；这个维度的子项全缺数时 available 为 false，值取中性。 */
export function dimensionValue(dimension: EmotionDimension, metrics: Metrics): { value: number; available: boolean } {
  let total = 0
  let acc = 0
  for (const term of dimension.terms) {
    if (!(term.key in metrics) || metrics[term.key] === undefined) continue
    const weight = Math.max(0, term.weight || 0)
    if (weight <= 0) continue
    acc += scoreOf(metrics[term.key], term.low, term.high) * weight
    total += weight
  }
  if (total <= 0) return { value: EMOTION_NEUTRAL, available: false }
  // 权重和已是 1 时不做除法（原实现的注释：0.45+0.25+0.20+0.10 在浮点下不是 1，除一趟会把 .5 推过舍入边界）。
  const weighted = Math.abs(total - 1) < 1e-9 ? acc : acc / total
  return { value: dimension.invert ? 100 - pyRound(weighted) : pyRound(weighted), available: true }
}

export function levelOf(score: number, thresholds: EmotionConfig['thresholds']): EmotionLevel {
  for (const level of ['strong', 'warm', 'neutral', 'cold'] as const) if (score >= thresholds[level]) return level
  return 'frozen'
}

export type EmotionResult = {
  score: number
  level: EmotionLevel
  dimensions: { key: string; value: number; weight: number; available: boolean }[]
  /** 子项全缺数、按中性 50 算进总分的维度。 */
  missing: string[]
}

/** 维度分按维度权重合成总分（原 compute 的后半段）：权重全相等或和不为正时等权平均，否则加权平均，取整照 Python 的 round。 */
export function combinedScore(dimensions: readonly { value: number; weight: number }[]): number {
  if (dimensions.length === 0) return EMOTION_NEUTRAL
  const weights = dimensions.map((item) => item.weight)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const equal = weights.every((weight) => Math.abs(weight - weights[0]) < 1e-12)
  if (equal || total <= 0) return pyRound(dimensions.reduce((sum, item) => sum + item.value, 0) / dimensions.length)
  return pyRound(dimensions.reduce((sum, item) => sum + item.value * item.weight, 0) / total)
}

/** 指标 + 口径 → 总分、档位、各维度（原 compute）。 */
export function emotionScore(metrics: Metrics, config: EmotionConfig = TSP_EMOTION_CONFIG): EmotionResult {
  const dimensions = Object.entries(config.dimensions).map(([key, dimension]) => ({
    key,
    weight: dimension.weight,
    ...dimensionValue(dimension, metrics),
  }))
  const score = combinedScore(dimensions)
  return {
    score,
    level: levelOf(score, config.thresholds),
    dimensions,
    missing: dimensions.filter((item) => !item.available).map((item) => item.key),
  }
}

// —— 界面上可调的口径（#2670，TSP 对齐表 D06 / E02）——
// 服务只送六个维度分（cn.sentiment 的 indexScore…mainlineScore），不送子项的原始指标，所以界面上能调的是维度权重与四条档位线；
// 子项区间与子项权重要改数据集契约，另开票。合并与夹紧照 TSP emotion_score.py 的 merge_config / _normalize_thresholds（2026-12-05 读）。

/** 一格的自定义口径：维度权重（缺的维度用出厂值）与四条档位线。 */
export type EmotionTuning = {
  weights: Record<string, number>
  thresholds: EmotionConfig['thresholds']
}

const THRESHOLD_KEYS = ['strong', 'warm', 'neutral', 'cold'] as const

/** 出厂口径（TSP）的权重与档位线。 */
export function factoryTuning(config: EmotionConfig = TSP_EMOTION_CONFIG): EmotionTuning {
  return {
    weights: Object.fromEntries(Object.entries(config.dimensions).map(([key, dimension]) => [key, dimension.weight])),
    thresholds: { ...config.thresholds },
  }
}

/**
 * 档位线夹到 0–100 并保证降序（原 _normalize_thresholds）：用户把「强势」填得比「偏强」还低时按数值重排回填，
 * 保留相对关系，映射才单调。不是有限数的取中性 50。
 */
export function normalizeThresholds(thresholds: Readonly<Record<string, unknown>>): EmotionConfig['thresholds'] {
  const values = THRESHOLD_KEYS.map((key) => {
    const value = thresholds[key]
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : EMOTION_NEUTRAL
  }).sort((a, b) => b - a)
  return { strong: values[0], warm: values[1], neutral: values[2], cold: values[3] }
}

/**
 * 存在格子参数里的口径文字（JSON）→ 完整口径（原 merge_config 的维度权重与档位部分）：空、坏的 JSON 是出厂口径；
 * 权重只认有限的非负数，档位线只认有限数，其余沿用出厂值；出厂里没有的维度键丢掉。
 */
export function parseTuning(text: unknown, config: EmotionConfig = TSP_EMOTION_CONFIG): EmotionTuning {
  const base = factoryTuning(config)
  let raw: unknown
  try {
    raw = typeof text === 'string' && text ? JSON.parse(text) : null
  } catch {
    raw = null
  }
  if (typeof raw !== 'object' || raw === null) return base
  const given = raw as { weights?: unknown; thresholds?: unknown }
  const weights = { ...base.weights }
  if (typeof given.weights === 'object' && given.weights !== null)
    for (const key of Object.keys(weights)) {
      const value = (given.weights as Record<string, unknown>)[key]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) weights[key] = value
    }
  const thresholds: Record<string, unknown> = { ...base.thresholds }
  if (typeof given.thresholds === 'object' && given.thresholds !== null)
    for (const key of THRESHOLD_KEYS) {
      const value = (given.thresholds as Record<string, unknown>)[key]
      if (typeof value === 'number' && Number.isFinite(value)) thresholds[key] = value
    }
  return { weights, thresholds: normalizeThresholds(thresholds) }
}

/** 跟出厂口径一样吗（权重与档位线逐个比）。 */
export function isFactoryTuning(tuning: EmotionTuning, config: EmotionConfig = TSP_EMOTION_CONFIG): boolean {
  const base = factoryTuning(config)
  return (
    Object.keys(base.weights).every((key) => tuning.weights[key] === base.weights[key]) &&
    THRESHOLD_KEYS.every((key) => tuning.thresholds[key] === base.thresholds[key])
  )
}

export type TunedScore = { score: number | null; level: EmotionLevel | null; missing: string[] }

/**
 * 六个维度分 + 口径 → 总分与档位。权重为正的维度有一个缺数就不给总分（同 cn-pools-derived：不拿中性 50 充数）；
 * 权重为 0 的维度缺数不影响。权重全为 0 时照原实现等权平均，这时任一维度缺数都不给。
 */
export function tunedScore(
  values: Readonly<Record<string, number | null | undefined>>,
  tuning: EmotionTuning,
): TunedScore {
  const keys = Object.keys(tuning.weights)
  const allZero = keys.every((key) => tuning.weights[key] <= 0)
  const counted = keys.filter((key) => allZero || tuning.weights[key] > 0)
  const missing = counted.filter((key) => {
    const value = values[key]
    return typeof value !== 'number' || !Number.isFinite(value)
  })
  if (keys.length === 0 || missing.length > 0) return { score: null, level: null, missing }
  const score = combinedScore(
    keys.map((key) => ({ value: (values[key] as number | undefined) ?? EMOTION_NEUTRAL, weight: tuning.weights[key] })),
  )
  return { score, level: levelOf(score, tuning.thresholds), missing }
}
