// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  autoGroup,
  barFootprint,
  BUY_IMBALANCE,
  footprintRows,
  imbalances,
  pocRows,
  SELL_IMBALANCE,
  type FootprintRows,
  type ImbalanceRule,
} from './footprint'

/** 价位明细：[价位, 主动买, 主动卖]，笔数记 1，成交量是两边之和。 */
const levels = (rows: readonly (readonly [number, number, number])[]) =>
  Float64Array.from(rows.flatMap(([price, buy, sell]) => [price, buy + sell, 1, buy, sell]))

const rows = (list: readonly (readonly [number, number, number])[]) => footprintRows(levels(list), 1, 1)
const RULE: ImbalanceRule = { ratio: 1.5, minVolume: 0, minDiff: 0, ignoreZero: true }

describe('足迹：并行', () => {
  it('按几个最小价位并成一行，从 0 价位对齐；空行不给', () => {
    const merged = footprintRows(
      levels([
        [10.1, 1, 2],
        [10.2, 3, 4],
        [10.4, 5, 0],
        [10.9, 0, 6],
      ]),
      0.1,
      2,
    )
    expect([...merged.price]).toEqual([10, 10.2, 10.4, 10.8])
    expect([...merged.buy]).toEqual([1, 3, 5, 0])
    expect([...merged.sell]).toEqual([2, 4, 0, 6])
    expect([...merged.trades]).toEqual([1, 1, 1, 1])
    const wide = footprintRows(
      levels([
        [10.1, 1, 2],
        [10.2, 3, 4],
        [10.4, 5, 0],
      ]),
      0.1,
      5,
    )
    expect([...wide.price]).toEqual([10])
    expect([...wide.volume]).toEqual([15])
  })

  it('切换行高不改总量', () => {
    const source = levels([
      [100, 3, 1],
      [101, 0, 7],
      [103, 2, 2],
      [104, 9, 0],
      [107, 1, 1],
    ])
    const total = (merged: FootprintRows) => merged.volume.reduce((sum, value) => sum + value, 0)
    expect(total(footprintRows(source, 1, 1))).toBe(26)
    expect(total(footprintRows(source, 1, 2))).toBe(26)
    expect(total(footprintRows(source, 1, 5))).toBe(26)
  })
})

describe('足迹：失衡（斜对比）', () => {
  it('主动买跟低一档的主动卖比，主动卖跟高一档的主动买比；等于比例也算', () => {
    // 价位 100：卖 10；价位 101：买 15（= 150% × 10，买方失衡）、卖 3；价位 102：买 2（101 的卖 3 ≥ 1.5 × 2，卖方失衡）
    const marks = imbalances(
      rows([
        [100, 0, 10],
        [101, 15, 3],
        [102, 2, 0],
      ]),
      1,
      1,
      RULE,
    )
    expect([...marks]).toEqual([0, BUY_IMBALANCE | SELL_IMBALANCE, 0])
    expect([
      ...imbalances(
        rows([
          [100, 0, 10],
          [101, 14.9, 0],
        ]),
        1,
        1,
        RULE,
      ),
    ]).toEqual([0, 0])
  })

  it('对面是 0：忽略零值时不算，不忽略时有成交就算；隔着空行时对面当 0', () => {
    expect([
      ...imbalances(
        rows([
          [100, 0, 0],
          [101, 5, 0],
        ]),
        1,
        1,
        RULE,
      ),
    ]).toEqual([0, 0])
    expect([
      ...imbalances(
        rows([
          [100, 0, 0],
          [101, 5, 0],
        ]),
        1,
        1,
        { ...RULE, ignoreZero: false },
      ),
    ]).toEqual([0, BUY_IMBALANCE])
    expect([
      ...imbalances(
        rows([
          [100, 0, 10],
          [102, 50, 0],
        ]),
        1,
        1,
        { ...RULE, ignoreZero: false },
      ),
    ]).toEqual([SELL_IMBALANCE, BUY_IMBALANCE])
    expect([
      ...imbalances(
        rows([
          [100, 0, 10],
          [102, 50, 0],
        ]),
        1,
        1,
        RULE,
      ),
    ]).toEqual([0, 0])
  })

  it('相邻按最小价位算：最小价位 0.25 时 5000 与 5000.25 是相邻两行；当成 0.01 时中间隔着空行，忽略零值就永远不触发', () => {
    const quarter = levels([
      [5000, 0, 10],
      [5000.25, 15, 3],
      [5000.5, 2, 0],
    ])
    expect([...imbalances(footprintRows(quarter, 0.25, 1), 0.25, 1, RULE)]).toEqual([
      0,
      BUY_IMBALANCE | SELL_IMBALANCE,
      0,
    ])
    expect([...imbalances(footprintRows(quarter, 0.01, 1), 0.01, 1, RULE)]).toEqual([0, 0, 0])
  })

  it('最小量、最小差值', () => {
    const list = [
      [100, 0, 2],
      [101, 6, 0],
    ] as const
    expect([...imbalances(rows(list), 1, 1, { ...RULE, minVolume: 7 })]).toEqual([0, 0])
    expect([...imbalances(rows(list), 1, 1, { ...RULE, minVolume: 6 })]).toEqual([0, BUY_IMBALANCE])
    expect([...imbalances(rows(list), 1, 1, { ...RULE, minDiff: 5 })]).toEqual([0, 0])
    expect([...imbalances(rows(list), 1, 1, { ...RULE, minDiff: 4 })]).toEqual([0, BUY_IMBALANCE])
  })
})

describe('足迹：POC 与价值区', () => {
  it('POC 并列的都算', () => {
    expect(
      pocRows(
        rows([
          [100, 5, 0],
          [101, 2, 1],
          [102, 0, 5],
        ]),
      ),
    ).toEqual([0, 2])
    expect(pocRows(rows([]))).toEqual([])
  })

  it('每根柱的价值区用成交量分布的算法（studies/profile.ts）：从 POC 往两边扩到 70%', () => {
    // 量：10, 20, 50, 15, 5（共 100）。POC 在 2；先并 1（20 > 15）到 70，够了。
    const bar = {
      priceVolumes: levels([
        [100, 10, 0],
        [101, 20, 0],
        [102, 50, 0],
        [103, 15, 0],
        [104, 5, 0],
      ]),
    }
    expect(barFootprint(bar, 1, 1, null, 0.7)!.valueArea).toEqual({ low: 1, high: 2 })
    expect(barFootprint(bar, 1, 1, null, null)!.valueArea).toBeNull()
  })
})

describe('足迹：自动行高', () => {
  it('一行至少几像素：挑 1、2、5、10… 个最小价位', () => {
    expect(autoGroup(0.1, 100, 14)).toBe(2)
    expect(autoGroup(0.1, 140, 14)).toBe(1)
    expect(autoGroup(0.1, 1, 14)).toBe(200)
    expect(autoGroup(0.25, 4, 14)).toBe(20)
  })
})
