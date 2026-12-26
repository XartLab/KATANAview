// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ashareTools } from './ashare-tools'
import { poolBuckets } from './pulse-buckets'

const day = [
  { field: 'limitDown', count: 65 },
  { field: 'downOver7', count: 344 },
  { field: 'flat', count: 50 },
  { field: 'upOver7', count: 22 },
  { field: 'limitUp', count: 24 },
]
const counts = (buckets: { count: number | null }[]) => buckets.map((bucket) => bucket.count)

describe('涨停、跌停只有一个数', () => {
  it('分布柱两头跟池子一样，差的那只从旁边一档挪，总数不变（2026-12-25：池子 66，分布 65）', () => {
    expect(counts(poolBuckets(day, { limitUp: 24, limitDown: 66 }))).toEqual([66, 343, 50, 22, 24])
  })
  it('池子没取到、或者旁边一档不够挪，照原样', () => {
    expect(counts(poolBuckets(day, { limitUp: null, limitDown: null }))).toEqual(counts(day))
    expect(counts(poolBuckets(day, { limitUp: 60, limitDown: 65 }))).toEqual(counts(day))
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
