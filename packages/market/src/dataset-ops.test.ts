// SPDX-License-Identifier: AGPL-3.0-only
// 数据集操作的纯逻辑对金样例（#2860）。bucket 与 offset 两节是 tick-stock-panel（MIT，提交 4f4cc5d）的 _Bucket、compute_offset 跑出来的
// （packages/market/scripts/dataset_ops_reference.py），syncWindow 一节按 TSP 的 15:30 收盘判据手算，每条写了为什么。
import { describe, expect, it } from 'vite-plus/test'
import {
  EXTEND_MAX,
  coolingLeft,
  extendStart,
  fullBucket,
  queuedOf,
  splitRange,
  syncWindow,
  takeTokens,
  usedInWindow,
  validExtend,
  type Bucket,
  type OpsCalendar,
} from './dataset-ops'
import golden from './dataset-ops.golden.json'

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`)

describe('令牌桶对 TSP _Bucket.consume', () => {
  for (const { rpm, steps } of golden.bucket)
    it(`rpm ${rpm}：每一步要等的时间与剩下的令牌`, () => {
      let bucket: Bucket = fullBucket(rpm, 0)
      for (const step of steps) {
        const taken = takeTokens(bucket, step.at * 1000, step.take)
        bucket = taken.bucket
        expect(taken.waitMs / 1000).toBeCloseTo(step.wait, 6)
        expect(bucket.tokens).toBeCloseTo(step.tokens, 6)
      }
    })

  it('不改入参（状态是值）', () => {
    const bucket = fullBucket(60, 0)
    takeTokens(bucket, 0, 5)
    expect(bucket.tokens).toBe(60)
  })
})

describe('扩展历史的起点对 TSP compute_offset', () => {
  for (const item of golden.offset)
    it(`${item.earliest} 往前 ${item.value} ${item.unit} → ${item.start}`, () => {
      expect(extendStart(day(item.earliest), item.value, item.unit as 'day' | 'month' | 'year')).toBe(day(item.start))
    })

  it('上限照 TSP 数据页：年 10、月 36；不是正整数不收', () => {
    expect(validExtend(EXTEND_MAX.year, 'year')).toBe(true)
    expect(validExtend(EXTEND_MAX.year + 1, 'year')).toBe(false)
    expect(validExtend(EXTEND_MAX.month, 'month')).toBe(true)
    expect(validExtend(0, 'month')).toBe(false)
    expect(validExtend(1.5, 'month')).toBe(false)
  })
})

describe('立即同步的增量区间（A 股 15:30 定版线）', () => {
  for (const item of golden.syncWindow.cases)
    it(item.why, () => {
      const window = syncWindow({
        coveredTo: day(item.coveredTo),
        now: Date.parse(item.now),
        calendar: item.calendar as OpsCalendar,
        settleMs: golden.syncWindow.settleMs,
      })
      expect(window).toEqual({ from: day(item.from), to: day(item.to), final: item.final, pending: item.pending })
    })
})

describe('切段与计数', () => {
  it('按块长从早到晚切，最后一段到终点为止', () => {
    expect(splitRange(day('2026-01-01'), day('2026-03-01'), 28)).toEqual([
      { from: day('2026-01-01'), to: day('2026-01-29') },
      { from: day('2026-01-29'), to: day('2026-02-26') },
      { from: day('2026-02-26'), to: day('2026-03-01') },
    ])
    expect(splitRange(day('2026-01-02'), day('2026-01-02'), 1)).toEqual([])
  })

  it('近 1 分钟用量是滑动窗口：正好一分钟前那次不算', () => {
    expect(usedInWindow([0, 1000, 30_000, 59_999], 60_000)).toBe(3)
    expect(usedInWindow([], 60_000)).toBe(0)
  })

  it('排队合计不含正在跑的；冷却按快照时刻算剩余', () => {
    const rate = {
      at: 1000,
      queuedOps: 2,
      runningOps: 1,
      waitingRequests: 3,
      usedLastMinute: 10,
      rpm: 60,
      coolingUntil: 31_000,
    }
    expect(queuedOf(rate)).toBe(5)
    expect(coolingLeft(rate)).toBe(30_000)
    expect(coolingLeft({ ...rate, coolingUntil: 0 })).toBe(0)
  })
})
