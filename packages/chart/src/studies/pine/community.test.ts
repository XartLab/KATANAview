// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../../model/types'
import { computeStudy, studyDef } from '../registry'
import { loadCommunityStudies, PINE_COMMUNITY } from './community'

/** 固定的假行情：几段大小不同的波叠一个缓坡，摆动点和突破都有。 */
const bars: Bar[] = Array.from({ length: 600 }, (_, i) => {
  const mid = (n: number) => 100 + 12 * Math.sin(n / 23) + 5 * Math.sin(n / 7) + 2 * Math.sin(n / 3) + n / 100
  const open = mid(i - 1)
  const close = mid(i)
  const spike = i % 41 === 0 ? 3 : 0
  return {
    time: 1_700_000_000_000 + i * 3_600_000,
    open,
    high: Math.max(open, close) + 0.5 + spike,
    low: Math.min(open, close) - 0.5 - spike,
    close,
    volume: 1000 + (i % 13) * 100 + spike * 2000,
  }
})

const run = (id: string, params: Record<string, number | string | boolean> = {}) => {
  const def = studyDef(id)!
  return computeStudy(def, bars, params)
}
const counts = (id: string) => {
  const marks = run(id).marks ?? {}
  return [marks.segments?.length ?? 0, marks.shapes?.length ?? 0, marks.rects?.length ?? 0]
}

describe('社区指标：画线、标签、框', () => {
  beforeAll(loadCommunityStudies)

  it('每个都在注册表里、有能改的参数、在固定行情上画得出东西', () => {
    for (const { id } of PINE_COMMUNITY) {
      expect(studyDef(id), id).toBeDefined()
      expect(studyDef(id)!.inputs.length, id).toBeGreaterThan(0)
      expect(
        counts(id).reduce((a, b) => a + b),
        id,
      ).toBeGreaterThan(0)
    }
  })

  it('固定行情上的个数（线段、标签、框）', () => {
    expect(Object.fromEntries(PINE_COMMUNITY.map(({ id }) => [id, counts(id)]))).toMatchInlineSnapshot(`
      {
        "breakout-boxes": [
          0,
          1,
          3,
        ],
        "breakout-finder": [
          8,
          2,
          0,
        ],
        "double-zig-zag-with-hhll": [
          51,
          51,
          0,
        ],
        "market-structure-by-leviathan": [
          10,
          29,
          0,
        ],
        "order-block-finder": [
          6,
          88,
          0,
        ],
        "pivot-points-high-low-multi-time-frame": [
          15,
          15,
          0,
        ],
        "pivot-trendlines-with-breaks": [
          4,
          2,
          0,
        ],
        "rsi-swing-indicator-v2": [
          26,
          27,
          0,
        ],
        "support-resistance-dynamic": [
          6,
          6,
          0,
        ],
        "trendline-breakouts-with-targets": [
          16,
          16,
          0,
        ],
      }
    `)
  })

  it('坐标是有限数，时间换成了序号', () => {
    for (const { id } of PINE_COMMUNITY)
      for (const segment of run(id).marks?.segments ?? []) {
        for (const value of [segment.from.index, segment.from.price, segment.to.index, segment.to.price])
          expect(Number.isFinite(value), id).toBe(true)
        expect(Math.abs(segment.to.index), id).toBeLessThan(bars.length + 200)
      }
  })

  it('摆动点趋势线的端点落在真实的最高价或最低价上', () => {
    const segments = run('pivot-trendlines-with-breaks').marks?.segments ?? []
    expect(segments.length).toBeGreaterThan(0)
    for (const { from } of segments) {
      const bar = bars[from.index]
      expect([bar.high, bar.low].some((price) => Math.abs(price - from.price) < 1e-9)).toBe(true)
    }
  })

  it('改参数，画出来的跟着变', () => {
    const period = studyDef('breakout-finder')!.inputs.find((input) => input.type === 'int')!
    const changed = run('breakout-finder', { [period.key]: Number(period.default) * 3 })
    expect(JSON.stringify(changed.marks)).not.toBe(JSON.stringify(run('breakout-finder').marks))
  })

  it('多周期枢轴在日线图上默认参数也画得出，时间框架能改', () => {
    const def = studyDef('pivot-points-high-low-multi-time-frame')!
    expect(def.inputs.find((input) => input.key === 'timeframe')?.type).toBe('enum')
    const daily = bars.map((bar, i) => ({ ...bar, time: 1_700_000_000_000 + i * 86_400_000 }))
    expect(computeStudy(def, daily).marks?.segments?.length ?? 0).toBeGreaterThan(0)
    // 默认 240 比日线短：图例要写明按图表周期算；不短时不写。
    expect(computeStudy(def, daily).notes?.at(-1)?.key).toBe('lowerTimeframe')
    expect(computeStudy(def, daily, { timeframe: 'W' }).notes).toBeUndefined()
  })
})
