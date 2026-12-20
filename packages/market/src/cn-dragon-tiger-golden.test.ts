// SPDX-License-Identifier: AGPL-3.0-only
// 龙虎榜派生的金样例（#2663）：cn-dragon-tiger-derived.vectors.json 是手算的（口径与出处写在它的 source 里）。
// 覆盖：机构 / 北向 / 营业部怎么认与简称；同票同边按金额排名次（同额、上游给了名次、几条原因、金额缺）；
// 全日席位里又买又卖、净额 0 的席位合成一行带两边名次，只在一边上榜的另一边名次是 null；上榜个股的合计与点开看到的买入前五、卖出前五。
import { describe, expect, it } from 'vite-plus/test'
import {
  dragonTigerDayRows,
  dragonTigerStockRows,
  parseSeatChips,
  rankSeatRows,
  seatKindOf,
  seatShortOf,
  seatSides,
} from './cn-dragon-tiger-derived'
import type { DatasetRow } from './wire/dataset'
import vectors from './cn-dragon-tiger-derived.vectors.json'

describe('龙虎榜金样例：席位怎么认', () => {
  it.each(vectors.kinds)('$name', ({ seat, institution, kind, short }) => {
    const got = seatKindOf(seat, institution)
    expect(got).toBe(kind)
    expect(seatShortOf(seat, got)).toBe(short)
  })
})

describe('龙虎榜金样例：名次', () => {
  it.each(vectors.ranks)('$name', ({ rows, ranks }) => {
    const input = rows as DatasetRow[]
    const before = JSON.stringify(input)
    expect(rankSeatRows(input).map((row) => row.rank)).toEqual(ranks)
    // 不改入参。
    expect(JSON.stringify(input)).toBe(before)
  })
})

describe('龙虎榜金样例：全日席位与上榜个股', () => {
  const { daily, seats, rows, stocks } = vectors.day
  const day = dragonTigerDayRows(daily as DatasetRow[], new Map(Object.entries(seats as Record<string, DatasetRow[]>)))

  it(vectors.day.name, () => {
    expect(day).toEqual(rows)
  })

  it.each(stocks)(
    '上榜个股 $symbol 的合计、席位次序与买入前五、卖出前五',
    ({ chips, buyTop, sellTop, ...expected }) => {
      const row = dragonTigerStockRows(daily as DatasetRow[], day).find((item) => item.symbol === expected.symbol)
      expect(row).toMatchObject(expected)
      const parsed = parseSeatChips(row?.seats)
      expect(parsed.map((chip) => chip.seat)).toEqual(chips)
      const sides = seatSides(parsed)
      expect(sides.buy.map((chip) => chip.seat)).toEqual(buyTop)
      expect(sides.sell.map((chip) => chip.seat)).toEqual(sellTop)
    },
  )
})
