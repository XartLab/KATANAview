// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ashareTools } from './ashare-tools'
import { poolBuckets as align } from './pulse-buckets'

const day = [
  { field: 'limitDown', count: 65 },
  { field: 'downOver7', count: 344 },
  { field: 'flat', count: 50 },
  { field: 'upOver7', count: 22 },
  { field: 'limitUp', count: 24 },
]
const SAME = { buckets: '2026-12-25', pool: '2026-12-25' }
const poolBuckets = (
  buckets: typeof day,
  pool: Parameters<typeof align>[1],
  days: Parameters<typeof align>[2] = SAME,
) => align(buckets, pool, days)
const counts = (buckets: { count: number | null }[]) => buckets.map((bucket) => bucket.count)

describe('涨停、跌停只有一个数', () => {
  it('分布柱两头跟池子一样，差的那只从旁边一档挪，总数不变（2026-12-25：池子 66，分布 65）', () => {
    expect(counts(poolBuckets(day, { limitUp: 24, limitDown: 66 }))).toEqual([66, 343, 50, 22, 24])
  })
  it('池子没取到、或者旁边一档不够挪，照原样', () => {
    expect(counts(poolBuckets(day, { limitUp: null, limitDown: null }))).toEqual(counts(day))
    expect(counts(poolBuckets(day, { limitUp: 60, limitDown: 65 }))).toEqual(counts(day))
  })
  it('两份数不是同一天的（选了 12-08，分布还是 12-25 的）、说不出哪天的，照原样，不拼成一张图', () => {
    const pool = { limitUp: 24, limitDown: 66 }
    for (const days of [
      { buckets: '2026-12-25', pool: '2026-12-08' },
      { buckets: null, pool: '2026-12-08' },
      { buckets: null, pool: null },
    ])
      expect(counts(poolBuckets(day, pool, days))).toEqual(counts(day))
  })
  it('全景条和市场宽度里每张表都按选的那天取，不混两天的数', () => {
    for (const id of ['cn-desk-pulse', 'cn-market-pulse', 'cn-market-breadth']) {
      const text = JSON.stringify(ashareTools.find((tool) => tool.id === id)!.definition)
      for (const [call] of text.matchAll(/\{"dataset":"cn\.(?:breadth|sentiment|indices)"[^}]*\}?/g))
        expect(call, id).toContain('/tradeDate')
    }
  })
  it('全景条的涨停、跌停取自 cn.sentiment（四池），跟盘后报头同一张表', () => {
    for (const id of ['cn-desk-pulse', 'cn-market-pulse']) {
      const pulse = ashareTools
        .find((tool) => tool.id === id)!
        .definition.components.find((item) => item.component === 'MarketPulse') as unknown as {
        counts: Record<string, unknown>
      }
      for (const key of ['limitUp', 'limitDown']) expect(JSON.stringify(pulse.counts[key])).toContain('cn.sentiment')
    }
  })
})
