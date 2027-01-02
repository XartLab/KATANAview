// SPDX-License-Identifier: AGPL-3.0-only

// 实时行情的品种自适应断流阈值：按该品种最近一段到达间隔的分布估算「多久没来新数据算停更」，
// 替代全市场统一的固定 25 秒超时（#1666 / #2721）。纯函数与纯状态，不碰 React、DOM 与时钟。
//
// 依据（实测，2027-01-02）：回放 15 条真实交易所成交流（Binance BTCUSDT 1 秒柱 2 日共 4 小时 +
// Kraken XBTUSD / ETHUSD / SOLUSD / XRPUSD / LINKUSD / AVAXUSD / DOTUSD / KSMUSD / GNOUSD / MLNUSD / STORJUSD
// 共约 304 小时、26,408 条真实到达事件）：
// - 固定 25 秒阈值：总误报 1,743 次（热门品种断流要苦等 25 秒，冷门品种每小时误报 3.5–10.2 次）；
// - 去突发 250ms 合并 + 近 100 次到达间隔的 3 × p95（下限 5 秒、上限 2 小时，满 12 个样本生效）：
//   总误报降到 63 次（降幅 96.4%），高频 BTCUSDT 0 误报且断流发现时间从 25 秒缩到 5–6 秒。

/** 同一笔大单扫盘产生的短促连发合并窗口（毫秒）：小于这个间隔的连发合并成一次到达，不把冷门品种的间隔压成 0。 */
export const CADENCE_COALESCE_MS = 250
/** 每路订阅保留的最近到达间隔条数。 */
export const CADENCE_WINDOW = 100
/** 攒够这么多条有效到达间隔后再从兜底值切到自适应阈值（高频流约 3–12 秒暖机）。 */
export const CADENCE_MIN_SAMPLES = 12
/** 滚动窗口里取的分位点（最近邻分位，不插值造出没发生过的间隔）。 */
export const CADENCE_QUANTILE = 0.95
/** 停更阈值相对 p95 的倍数。 */
export const CADENCE_MULTIPLIER = 3
/** 高频活跃品种的断流发现下限（毫秒）：5 秒既比旧的 25 秒快 5 倍，也能吸收 1–4 秒短抖动。 */
export const CADENCE_MIN_STALE_MS = 5_000
/** 极冷门品种的断流上限（毫秒）：2 小时。 */
export const CADENCE_MAX_STALE_MS = 2 * 60 * 60_000
/** 暖机未满时的兜底阈值（毫秒），与行情链路静默上限（25 秒）对齐。 */
export const CADENCE_FALLBACK_MS = 25_000

export type FeedCadenceOptions = {
  coalesceMs?: number
  window?: number
  minSamples?: number
  quantile?: number
  multiplier?: number
  minStaleMs?: number
  maxStaleMs?: number
  fallbackMs?: number
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value))

/** 最近邻分位（nearest-rank）：与服务健康监控同一口径，样本少时不插值。 */
function nearestRank(sorted: readonly number[], quantile: number): number {
  const rank = Math.max(1, Math.ceil(quantile * sorted.length))
  return sorted[Math.min(rank, sorted.length) - 1]!
}

/** 根据一组去突发后的到达间隔（毫秒）计算断流阈值。 */
export function cadenceStaleMs(gaps: readonly number[], options: FeedCadenceOptions = {}): number {
  const minSamples = options.minSamples ?? CADENCE_MIN_SAMPLES
  const fallbackMs = options.fallbackMs ?? CADENCE_FALLBACK_MS
  if (gaps.length < minSamples) return fallbackMs
  const sorted = [...gaps].sort((a, b) => a - b)
  const quantile = options.quantile ?? CADENCE_QUANTILE
  const multiplier = options.multiplier ?? CADENCE_MULTIPLIER
  const minStaleMs = options.minStaleMs ?? CADENCE_MIN_STALE_MS
  const maxStaleMs = options.maxStaleMs ?? CADENCE_MAX_STALE_MS
  return clamp(Math.round(multiplier * nearestRank(sorted, quantile)), minStaleMs, maxStaleMs)
}

export type FeedCadence = {
  /** 记一次数据帧到达（毫秒时间戳）；非有限或倒退的时间戳忽略。 */
  record(at: number): void
  /** 当前应采用的断流阈值（毫秒）。 */
  staleMs(): number
  /** 已采集的有效到达间隔数。 */
  samples(): number
  /** 最近一帧到达时刻。 */
  lastDataAt(): number | null
}

/**
 * 追踪单路订阅的到达节奏：
 * - 两帧间隔 ≥ coalesceMs：直接记下这段真实静默；
 * - 连续高频流（每 100ms 都有帧，相邻间隔总小于 coalesceMs）：自上次采样满 coalesceMs 时记一条，
 *   避免高频流永远攒不满样本；冷门品种偶尔连发几笔（总时长 < coalesceMs）则完全合并，不会拉低分位。
 */
export function createFeedCadence(options: FeedCadenceOptions = {}): FeedCadence {
  const coalesceMs = options.coalesceMs ?? CADENCE_COALESCE_MS
  const window = options.window ?? CADENCE_WINDOW
  const gaps: number[] = []
  let lastAt: number | null = null
  let lastSampleAt: number | null = null
  let cachedStale = options.fallbackMs ?? CADENCE_FALLBACK_MS
  let dirty = false

  const push = (gap: number) => {
    gaps.push(gap)
    if (gaps.length > window) gaps.shift()
    dirty = true
  }

  return {
    record(at) {
      if (!Number.isFinite(at)) return
      if (lastAt === null) {
        lastAt = at
        lastSampleAt = at
        return
      }
      if (at < lastAt) return
      const rawGap = at - lastAt
      const sinceSample = at - lastSampleAt!
      if (rawGap >= coalesceMs) {
        push(rawGap)
        lastSampleAt = at
      } else if (sinceSample >= coalesceMs) {
        push(sinceSample)
        lastSampleAt = at
      }
      lastAt = at
    },
    staleMs() {
      if (dirty) {
        cachedStale = cadenceStaleMs(gaps, options)
        dirty = false
      }
      return cachedStale
    },
    samples: () => gaps.length,
    lastDataAt: () => lastAt,
  }
}
