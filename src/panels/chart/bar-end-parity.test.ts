// SPDX-License-Identifier: AGPL-3.0-only
import { barEndTime } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { FRAME_UNITS, canonicalFrame, frameMs, type FrameUnit } from '@katanaview/market/frames'
import { bucketEnd, bucketRule, bucketStart } from '@katanaview/market/resample'

// 图表包的现价倒计时用 barEndTime 算「这一根什么时候收」，图表包不依赖市场包，所以那条规则各写了一份；
// 这里把它跟市场包的桶终点（bucketEnd）逐个对（两个包互不依赖，对拍只能放在应用这一层）：每个单位挑几个数字、一批随机时刻，起点取桶的起点。

const SAMPLES: Record<FrameUnit, readonly number[]> = {
  S: [1, 5, 45, 59],
  M: [1, 7, 45, 90, 1439],
  H: [1, 3, 5, 12, 23],
  D: [1, 2, 3, 365],
  W: [1, 2, 52],
  MN: [1],
}

describe('图表包的收柱时间跟市场包的桶终点一致', () => {
  it('秒、分、时、日、周的各种数字，随机时刻所在桶：barEndTime(桶起点, 周期) 等于 bucketEnd', () => {
    let seed = 20261015
    const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
    const times = [
      Date.UTC(2026, 9, 15, 23, 56), // 当天最后一根的尾巴
      Date.UTC(2026, 9, 15, 0, 0),
      ...Array.from({ length: 2000 }, () => Date.UTC(2015, 0, 1) + Math.floor(random() * 17 * 365 * 86_400_000)),
    ]
    let truncated = 0
    for (const unit of FRAME_UNITS) {
      for (const n of SAMPLES[unit]) {
        const frame = canonicalFrame(unit, n)
        const ms = frame && frameMs(frame)
        if (!frame || ms === null) continue
        const rule = bucketRule(frame)
        for (const time of times) {
          const start = bucketStart(time, rule)
          const end = bucketEnd(start, rule)
          expect(barEndTime(start, ms), `${unit}${n} @ ${new Date(time).toISOString()}`).toBe(end)
          if (end - start < ms) truncated++
        }
      }
    }
    // 对拍里确实遇到了被截短的最后一根（不然这条测试什么都没测）。
    expect(truncated).toBeGreaterThan(0)
  })
})
