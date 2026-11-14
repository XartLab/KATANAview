// SPDX-License-Identifier: AGPL-3.0-only
// 用例改写自 order-flow-screener（Apache-2.0，提交 3b895b7）__tests__/derivatives.test.ts，2026-11-12 读；固定时间。
import { describe, expect, it } from 'vite-plus/test'
import type { Liquidation } from '@katanaview/chart/datafeed'
import {
  bucketLiquidations,
  isLiquidationCascade,
  summarizeLiquidations,
  type LiquidationBucket,
} from './liquidation-buckets'

/** 名义额 = notional（价 1 × 量 notional）；long = 多头被强平 = 强平单 sell。 */
const liq = (time: number, side: 'long' | 'short', notional: number): Liquidation => ({
  id: `${time}-${side}-${notional}`,
  time,
  price: 1,
  amount: notional,
  side: side === 'long' ? 'sell' : 'buy',
})

const bucket = (time: number, longNotional: number, shortNotional = 0): LiquidationBucket => ({
  time,
  longNotional,
  shortNotional,
  longQty: 0,
  shortQty: 0,
  count: 1,
})

describe('bucketLiquidations', () => {
  it('按多空分桶，空桶保留', () => {
    const buckets = bucketLiquidations(
      [liq(1_000, 'long', 500), liq(59_000, 'long', 100), liq(59_500, 'short', 50), liq(60_100, 'short', 25)],
      10_000,
      7,
      60_500,
    )
    expect(buckets.map((b) => b.time)).toEqual([0, 10_000, 20_000, 30_000, 40_000, 50_000, 60_000])
    expect(buckets[0].longNotional).toBe(500)
    expect(buckets[5]).toMatchObject({ longNotional: 100, shortNotional: 50, count: 2 })
    expect(buckets[6]).toMatchObject({ shortNotional: 25, count: 1 })
    expect(buckets[1].count).toBe(0)
  })

  it('名义额取价 × 量，数量单独累计', () => {
    const [b] = bucketLiquidations(
      [
        { id: 'a', time: 5, price: 100, amount: 2, side: 'sell' },
        { id: 'b', time: 6, price: 50, amount: 3, side: 'buy' },
      ],
      10,
      1,
      9,
    )
    expect(b).toMatchObject({ longNotional: 200, longQty: 2, shortNotional: 150, shortQty: 3, count: 2 })
  })

  it('空输入得到全空的桶', () => {
    const buckets = bucketLiquidations([], 10, 3, 25)
    expect(buckets.map((b) => b.time)).toEqual([0, 10, 20])
    expect(buckets.every((b) => b.count === 0 && b.longNotional === 0 && b.shortNotional === 0)).toBe(true)
  })

  it('单笔落进对应的桶', () => {
    const buckets = bucketLiquidations([liq(25, 'short', 7)], 10, 3, 29)
    expect(buckets.map((b) => b.shortNotional)).toEqual([0, 0, 7])
  })

  it('桶边界：起点属于这个桶，终点属于下一个桶；窗口外的丢掉', () => {
    const buckets = bucketLiquidations(
      [
        liq(9, 'long', 1),
        liq(10, 'long', 2),
        liq(19, 'long', 4),
        liq(20, 'long', 8),
        liq(-1, 'long', 16),
        liq(30, 'long', 32),
      ],
      10,
      2,
      15,
    )
    expect(buckets.map((b) => [b.time, b.longNotional])).toEqual([
      [0, 1],
      [10, 6],
    ])
  })

  it('全是一个方向时另一边为零', () => {
    const buckets = bucketLiquidations([liq(1, 'long', 3), liq(2, 'long', 4)], 10, 1, 5)
    expect(buckets[0]).toMatchObject({ longNotional: 7, shortNotional: 0, shortQty: 0, count: 2 })
  })

  it('桶宽或桶数不是正数时返回空数组', () => {
    expect(bucketLiquidations([liq(1, 'long', 1)], 0, 3, 5)).toEqual([])
    expect(bucketLiquidations([liq(1, 'long', 1)], 10, 0, 5)).toEqual([])
  })
})

describe('summarizeLiquidations', () => {
  it('汇总 since 之后的多空名义额、笔数和最大一笔', () => {
    const summary = summarizeLiquidations([liq(0, 'long', 10), liq(5_000, 'short', 40), liq(9_000, 'long', 30)], 4_000)
    expect(summary).toMatchObject({ longNotional: 30, shortNotional: 40, count: 2 })
    expect(summary.largest?.amount).toBe(40)
  })

  it('到货顺序略乱时，旧记录不遮住后面的新记录', () => {
    const shuffled = [liq(100_000, 'long', 5), liq(170_000, 'short', 7), liq(160_000, 'long', 9)]
    expect(summarizeLiquidations(shuffled, 165_000)).toMatchObject({ shortNotional: 7, longNotional: 0, count: 1 })
    const outOfOrder = [liq(170_000, 'long', 5), liq(150_000, 'long', 9), liq(171_000, 'short', 7)]
    expect(summarizeLiquidations(outOfOrder, 160_000)).toMatchObject({ longNotional: 5, shortNotional: 7, count: 2 })
  })

  it('空输入：全零，最大一笔为 null', () => {
    expect(summarizeLiquidations([], 0)).toEqual({ longNotional: 0, shortNotional: 0, count: 0, largest: null })
  })

  it('单笔；since 正好等于时间戳算在内', () => {
    const only = liq(1_000, 'short', 12)
    expect(summarizeLiquidations([only], 1_000)).toEqual({
      longNotional: 0,
      shortNotional: 12,
      count: 1,
      largest: only,
    })
    expect(summarizeLiquidations([only], 1_001).count).toBe(0)
  })

  it('全是一个方向', () => {
    const summary = summarizeLiquidations([liq(1, 'long', 2), liq(2, 'long', 3)], 0)
    expect(summary).toMatchObject({ longNotional: 5, shortNotional: 0, count: 2 })
  })

  it('slackMs 可调：设成 0 时越过 since 就停', () => {
    const list = [liq(160_000, 'long', 9), liq(100_000, 'long', 5), liq(170_000, 'short', 7)]
    expect(summarizeLiquidations(list, 165_000, 0).count).toBe(1)
    expect(summarizeLiquidations(list, 155_000, 0).count).toBe(1)
  })
})

describe('isLiquidationCascade', () => {
  const quiet = [10, 12, 9, 11, 10].map((v, i) => bucket(i, v))

  it('平静时不是连环，最近一桶远高于中位数时是', () => {
    expect(isLiquidationCascade(quiet)).toBe(false)
    expect(isLiquidationCascade([...quiet, bucket(9, 80)])).toBe(true)
  })

  it('倍数边界：恰好等于倍数算，差一点不算', () => {
    // 前序非空桶 [9,10,10,11,12] 的中位数是 10
    expect(isLiquidationCascade([...quiet, bucket(9, 50)])).toBe(true)
    expect(isLiquidationCascade([...quiet, bucket(9, 49.9)])).toBe(false)
    expect(isLiquidationCascade([...quiet, bucket(9, 30)], { multiple: 3 })).toBe(true)
  })

  it('多空合计一起算', () => {
    expect(isLiquidationCascade([...quiet, bucket(9, 30, 30)])).toBe(true)
  })

  it('绝对下限：不高于 floor 不算', () => {
    expect(isLiquidationCascade([...quiet, bucket(9, 80)], { floor: 80 })).toBe(false)
    expect(isLiquidationCascade([...quiet, bucket(9, 80)], { floor: 79 })).toBe(true)
  })

  it('桶少于 4 个，或前序没有 3 个非空桶：没有基线，返回 false', () => {
    expect(isLiquidationCascade([])).toBe(false)
    expect(isLiquidationCascade([bucket(0, 1), bucket(1, 1000), bucket(2, 1000)])).toBe(false)
    // 窗口里没有前序桶（只有最近一桶）
    expect(isLiquidationCascade([bucket(0, 1000)])).toBe(false)
    // 前序桶够 3 个但只有 2 个非空
    expect(isLiquidationCascade([bucket(0, 0), bucket(1, 5), bucket(2, 5), bucket(3, 1000)])).toBe(false)
    expect(isLiquidationCascade([bucket(0, 0), bucket(1, 5), bucket(2, 5), bucket(3, 1000)], { minHistory: 2 })).toBe(
      true,
    )
  })

  it('空桶不拉低中位数', () => {
    const sparse = [bucket(0, 0), bucket(1, 10), bucket(2, 0), bucket(3, 10), bucket(4, 10)]
    expect(isLiquidationCascade([...sparse, bucket(5, 49)])).toBe(false)
    expect(isLiquidationCascade([...sparse, bucket(5, 50)])).toBe(true)
  })
})
