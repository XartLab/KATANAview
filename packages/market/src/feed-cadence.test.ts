// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  CADENCE_FALLBACK_MS,
  CADENCE_MAX_STALE_MS,
  CADENCE_MIN_SAMPLES,
  CADENCE_MIN_STALE_MS,
  cadenceStaleMs,
  createFeedCadence,
} from './feed-cadence'

describe('品种自适应断流阈值（feed-cadence）', () => {
  it('样本不足时沿用 25 秒兜底，攒够 12 条后切到 3 × p95', () => {
    expect(cadenceStaleMs([1_000, 1_000, 1_000])).toBe(CADENCE_FALLBACK_MS)
    const active = Array.from({ length: CADENCE_MIN_SAMPLES }, () => 1_000)
    expect(cadenceStaleMs(active)).toBe(CADENCE_MIN_STALE_MS)
    // p95 = 4_000ms → 3 × 4_000 = 12_000ms
    const medium = [...Array.from({ length: 19 }, () => 4_000), 10_000]
    expect(cadenceStaleMs(medium)).toBe(12_000)
  })

  it('连续高频流（每 100ms / 250ms 一帧）不会漏采样，几秒后收敛到 5 秒下限', () => {
    for (const stepMs of [100, 250, 1_000]) {
      const cadence = createFeedCadence()
      for (let i = 0; i < 60; i++) cadence.record(i * stepMs)
      expect(cadence.samples()).toBeGreaterThanOrEqual(CADENCE_MIN_SAMPLES)
      expect(cadence.staleMs()).toBe(CADENCE_MIN_STALE_MS)
    }
  })

  it('冷门品种连发多笔扫盘（每 10 分钟一阵、每阵 8 笔间隔 1ms）：不被 1ms 压低，阈值放宽到 30 分钟', () => {
    const cadence = createFeedCadence()
    for (let burst = 0; burst < 20; burst++) {
      const base = burst * 600_000
      for (let k = 0; k < 8; k++) cadence.record(base + k)
    }
    expect(cadence.samples()).toBe(19)
    expect(cadence.staleMs()).toBe(3 * (600_000 - 7))
  })

  it('极端稀疏品种封顶在 2 小时，不会无限拉长', () => {
    const cadence = createFeedCadence()
    for (let i = 0; i < 15; i++) cadence.record(i * 3_600_000)
    expect(cadence.staleMs()).toBe(CADENCE_MAX_STALE_MS)
  })

  it('倒退或非有限时间戳被忽略，不破坏上次到达时刻', () => {
    const cadence = createFeedCadence()
    cadence.record(Number.NaN)
    cadence.record(10_000)
    cadence.record(9_000)
    cadence.record(Infinity)
    expect(cadence.lastDataAt()).toBe(10_000)
    expect(cadence.samples()).toBe(0)
  })

  it('品种从冷门变活跃后，滚动窗口（100 条）会逐步收紧阈值', () => {
    const cadence = createFeedCadence()
    let t = 0
    for (let i = 0; i < 20; i++) {
      t += 60_000
      cadence.record(t)
    }
    expect(cadence.staleMs()).toBe(180_000)
    for (let i = 0; i < 110; i++) {
      t += 1_000
      cadence.record(t)
    }
    expect(cadence.staleMs()).toBe(CADENCE_MIN_STALE_MS)
  })
})
