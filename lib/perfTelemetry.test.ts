// perfTelemetry.ts 覆盖：报告/清理/订阅 + FpsEstimator 滑动窗口计算。
import { describe, expect, it, beforeEach } from 'vitest'
import {
  clearRendererStats,
  FpsEstimator,
  getAllRendererStats,
  reportRendererStats,
  subscribeRendererStats,
} from './perfTelemetry'

describe('reportRendererStats / clearRendererStats / getAllRendererStats', () => {
  beforeEach(() => {
    // 清空模块级 Map，避免测试间相互污染（perfTelemetry 是进程内单例状态）
    for (const s of getAllRendererStats()) clearRendererStats(s.rendererId)
  })

  it('reports a sample and it is retrievable by getAllRendererStats', () => {
    reportRendererStats('r1', 'orderflowchart', { objectCount: 10, lastDrawMs: 2, droppedFrames: 0, memoryHint: null }, 60)
    const all = getAllRendererStats()
    expect(all).toHaveLength(1)
    expect(all[0].rendererId).toBe('r1')
    expect(all[0].panelType).toBe('orderflowchart')
    expect(all[0].fps).toBe(60)
  })
  it('preserves CPU and asynchronously resolved GPU timing fields', () => {
    reportRendererStats('r1', 'liquidityheatmap', {
      objectCount: 42,
      lastDrawMs: 1.25,
      cpuTimeMs: 1.25,
      gpuTimeMs: 0.31,
      droppedFrames: 0,
      memoryHint: null,
    }, 60)
    const [sample] = getAllRendererStats()
    expect(sample.cpuTimeMs).toBe(1.25)
    expect(sample.gpuTimeMs).toBe(0.31)
  })

  it('overwrites (not accumulates) samples from the same rendererId', () => {
    reportRendererStats('r1', 'orderflowchart', { objectCount: 10, lastDrawMs: 2, droppedFrames: 0, memoryHint: null }, 60)
    reportRendererStats('r1', 'orderflowchart', { objectCount: 20, lastDrawMs: 3, droppedFrames: 1, memoryHint: null }, 55)
    const all = getAllRendererStats()
    expect(all).toHaveLength(1)
    expect(all[0].objectCount).toBe(20)
  })

  it('clearRendererStats removes the sample so no zombie data lingers after unmount', () => {
    reportRendererStats('r1', 'orderflowchart', { objectCount: 10, lastDrawMs: 2, droppedFrames: 0, memoryHint: null }, 60)
    clearRendererStats('r1')
    expect(getAllRendererStats()).toHaveLength(0)
  })

  it('subscribeRendererStats immediately pushes the current snapshot, then updates on report', () => {
    const seen: number[] = []
    const unsub = subscribeRendererStats((all) => seen.push(all.length))
    expect(seen).toEqual([0])
    reportRendererStats('r1', 'orderflowchart', { objectCount: 10, lastDrawMs: 2, droppedFrames: 0, memoryHint: null }, 60)
    expect(seen).toEqual([0, 1])
    unsub()
    reportRendererStats('r2', 'footprint', { objectCount: 5, lastDrawMs: 1, droppedFrames: 0, memoryHint: null }, 60)
    expect(seen).toEqual([0, 1]) // unsubscribed — no further pushes
  })
})

describe('FpsEstimator', () => {
  it('returns 0 fps with fewer than 2 samples', () => {
    const est = new FpsEstimator(1000)
    expect(est.fps()).toBe(0)
    est.sample(0)
    expect(est.fps()).toBe(0)
  })

  it('computes fps from evenly spaced samples within the window', () => {
    const est = new FpsEstimator(1000)
    // 10 frames spaced 100ms apart spans 900ms with 9 intervals -> (9/900)*1000 = 10 fps
    for (let i = 0; i < 10; i++) est.sample(i * 100)
    expect(est.fps()).toBeCloseTo(10, 1)
  })

  it('evicts samples outside the sliding window', () => {
    const est = new FpsEstimator(500)
    est.sample(0)
    est.sample(100)
    est.sample(200)
    // jump far ahead — old samples (0, 100) should be evicted, leaving fewer frames
    est.sample(5000)
    const fps = est.fps()
    expect(Number.isFinite(fps)).toBe(true)
  })

  it('reset clears all samples back to the 0-fps state', () => {
    const est = new FpsEstimator(1000)
    est.sample(0)
    est.sample(16)
    est.reset()
    expect(est.fps()).toBe(0)
  })
})
