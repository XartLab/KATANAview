// SPDX-License-Identifier: AGPL-3.0-only
import { averageCrosses } from '@katanaview/alerts'
import { computeStudy, studyDef } from '@katanaview/chart'
import fc from 'fast-check'
import { expect, it } from 'vite-plus/test'

// 分时均价的告警（@katanaview/alerts，在服务里判）与图上的箭头（图表包的 average-cross）各算各的：两个包互不引用，这里逐例比。

const MINUTE = 60_000
const START = Date.UTC(2026, 11, 21, 1, 30)

it('同一天的一分钟 K，告警报的就是图上标的那几根', () => {
  const price = fc.integer({ min: 990, max: 1010 })
  const row = fc.record({ close: price, high: fc.nat(5), low: fc.nat(5), volume: fc.nat(500) })
  fc.assert(
    fc.property(fc.array(row, { minLength: 1, maxLength: 240 }), (rows) => {
      const bars = rows.map(({ close, high, low, volume }, index) => ({
        time: START + index * MINUTE,
        open: close / 100,
        high: (close + high) / 100,
        low: (close - low) / 100,
        close: close / 100,
        volume,
      }))
      const drawn = computeStudy(studyDef('average-cross')!, bars).marks!.shapes!
      expect(averageCrosses(bars).map(({ at, up }) => [at, up])).toEqual(
        drawn.map(({ index, shape }) => [bars[index]!.time + MINUTE, shape === 'arrow-up']),
      )
    }),
  )
})
