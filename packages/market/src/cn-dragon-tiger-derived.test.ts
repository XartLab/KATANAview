// SPDX-License-Identifier: AGPL-3.0-only
// 龙虎榜两张派生表（#2463）：席位怎么分类、简称怎么取、几条上榜原因怎么合、又买又卖的席位怎么去重、上榜个股的合计与那一排席位。
import { describe, expect, it } from 'vite-plus/test'
import {
  dragonTigerDayRows,
  dragonTigerStockRows,
  firstRows,
  parseSeatChips,
  seatKindOf,
  seatShortOf,
} from './cn-dragon-tiger-derived'
import type { DatasetRow } from './wire/dataset'

const cp = (...points: number[]) => String.fromCodePoint(...points)
// 真实源的席位名长这样；测试里也用码点拼，不放中文字面量。
const INSTITUTION = cp(0x673a, 0x6784, 0x4e13, 0x7528)
const NORTHBOUND = cp(0x6caa, 0x80a1, 0x901a, 0x4e13, 0x7528)
const LIMITED = cp(0x80a1, 0x4efd, 0x6709, 0x9650, 0x516c, 0x53f8)
const BRANCH = cp(0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8)
const SUB = cp(0x5206, 0x516c, 0x53f8)
const place = cp(0x5317, 0x4eac)

const daily = (symbol: string, reason: string, net: number): DatasetRow => ({
  symbol,
  name: `N-${symbol}`,
  reason,
  changePercent: 10,
  netBuyAmount: net,
})
const seat = (
  symbol: string,
  name: string,
  code: string,
  buy: number,
  sell: number,
  reason: string,
  side: 'buy' | 'sell' = 'buy',
): DatasetRow => ({
  symbol,
  side,
  seat: name,
  seatCode: code,
  institution: code === '0',
  buyAmount: buy,
  sellAmount: sell,
  netAmount: buy - sell,
  reason,
})

describe('席位的类别与简称', () => {
  it('机构专用看上游的标记，沪深股通按席位名认，其余是营业部', () => {
    expect(seatKindOf(INSTITUTION, true)).toBe('institution')
    expect(seatKindOf(NORTHBOUND, false)).toBe('northbound')
    expect(seatKindOf(`Broker${LIMITED}${place}${BRANCH}`, false)).toBe('branch')
  })

  it('营业部简称：去掉券商全称与「证券营业部」后缀、分公司留着；认不出就用原名；机构与北向没有简称', () => {
    expect(seatShortOf(`Broker${LIMITED}${place}${BRANCH}`, 'branch')).toBe(place)
    // 分公司留着（#2663 设计评审）：只剩地名像个类别。
    expect(seatShortOf(`Broker${LIMITED}${place}${SUB}`, 'branch')).toBe(`${place}${SUB}`)
    expect(seatShortOf('Sim securities branch 2', 'branch')).toBe('Sim securities branch 2')
    // 去完是空的（席位名就是公司全称）：用原名，不留空。
    expect(seatShortOf(`Broker${LIMITED}`, 'branch')).toBe(`Broker${LIMITED}`)
    expect(seatShortOf(INSTITUTION, 'institution')).toBe('')
    expect(seatShortOf(NORTHBOUND, 'northbound')).toBe('')
  })
})

describe('全日席位与上榜个股', () => {
  const A = '600001.XSHG'
  const B = '300002.XSHE'
  const board = [daily(A, 'one-day', 5e7), daily(A, 'three-day', 9e7), daily(B, 'one-day', -2e7)]
  const seats = new Map<string, DatasetRow[]>([
    [
      A,
      [
        seat(A, INSTITUTION, '0', 6e7, 1e7, 'one-day'),
        seat(A, INSTITUTION, '0', 3e7, 0, 'one-day'),
        seat(A, 'Branch X', '9001', 2e7, 5e6, 'one-day'),
        // 同一个席位又在卖出榜：数一样，只留一行。
        seat(A, 'Branch X', '9001', 2e7, 5e6, 'one-day', 'sell'),
        seat(A, 'Branch Y', '9002', 1e7, 0, 'one-day'),
        seat(A, NORTHBOUND, '8001', 0, 4e7, 'one-day', 'sell'),
        // 三日榜上同一个席位：不是日榜里排最前的那条原因，不算。
        seat(A, 'Branch X', '9001', 8e7, 1e7, 'three-day'),
      ],
    ],
  ])

  it('同一只票几条上榜原因取日榜里排最前的那条', () => {
    expect(firstRows(board).map((row) => [row.symbol, row.reason])).toEqual([
      [A, 'one-day'],
      [B, 'one-day'],
    ])
  })

  it('全日席位：只留第一条原因的席位，又买又卖的去重，两家机构各留一行；席位没取到的票没有行', () => {
    const rows = dragonTigerDayRows(board, seats)
    expect(rows.map((row) => [row.symbol, row.seat, row.kind, row.netAmount])).toEqual([
      [A, INSTITUTION, 'institution', 5e7],
      [A, INSTITUTION, 'institution', 3e7],
      [A, 'Branch X', 'branch', 1.5e7],
      [A, 'Branch Y', 'branch', 1e7],
      [A, NORTHBOUND, 'northbound', -4e7],
    ])
    expect(rows.some((row) => row.symbol === B)).toBe(false)
  })

  it('席位行的原因跟日榜对不上（两边写法不一样）：不按原因筛，都留', () => {
    const rows = dragonTigerDayRows([daily(A, 'written differently', 1)], seats)
    expect(rows.filter((row) => row.seat === 'Branch X')).toHaveLength(2)
  })

  it('上榜个股：一只一行，三类席位各自的净额、净买入的营业部数、那一排席位按净额的绝对值排', () => {
    const day = dragonTigerDayRows(board, seats)
    const [a, b] = dragonTigerStockRows(board, day, { streaks: new Map([[A, 3]]), themes: new Map([[A, 'Theme']]) })
    expect(a).toMatchObject({
      symbol: A,
      reason: 'one-day',
      netBuyAmount: 5e7,
      sealed: true,
      streak: 3,
      theme: 'Theme',
      institutionNet: 8e7,
      northboundNet: -4e7,
      branchNet: 2.5e7,
      institutionSeats: 2,
      branchBuyers: 2,
      seatCount: 5,
    })
    expect(parseSeatChips(a!.seats).map((chip) => [chip.kind, chip.net])).toEqual([
      ['institution', 5e7],
      ['northbound', -4e7],
      ['institution', 3e7],
      ['branch', 1.5e7],
      ['branch', 1e7],
    ])
    // 席位没取到的票：行在，合计是 null 不是 0；不在涨停池里是没封板、没有连板数。
    expect(b).toMatchObject({
      symbol: B,
      sealed: false,
      streak: null,
      theme: null,
      institutionNet: null,
      branchNet: null,
      seatCount: null,
      seats: '[]',
    })
  })

  it('涨停池与涨停原因取不到：封板、连板、题材是 null（不知道），不写 false / 0', () => {
    const [a] = dragonTigerStockRows(board, dragonTigerDayRows(board, seats))
    expect(a).toMatchObject({ sealed: null, streak: null, theme: null })
  })

  it('seats 列的文字不是那个形状：回空数组，不抛', () => {
    expect(parseSeatChips('not json')).toEqual([])
    expect(parseSeatChips('{"a":1}')).toEqual([])
    expect(parseSeatChips(null)).toEqual([])
    expect(parseSeatChips('[{"seat":"S","kind":"other","net":1},{"seat":"T","kind":"branch","net":"x"}]')).toEqual([
      // 旧存档的席位只有四项（#2663 之前）：其余读作 null，不当 0。
      {
        seat: 'T',
        short: '',
        kind: 'branch',
        net: null,
        buy: null,
        sell: null,
        buyRank: null,
        sellRank: null,
        times: null,
        rise: null,
      },
    ])
  })
})

describe('席位的名次、战绩与机构买卖（#2663）', () => {
  const A = '600001.XSHG'
  const ranked = (row: DatasetRow, rank: number, extra: DatasetRow = {}): DatasetRow => ({ ...row, rank, ...extra })
  const board = [daily(A, 'one-day', 5e7)]
  const seats = new Map<string, DatasetRow[]>([
    [
      A,
      [
        ranked(seat(A, INSTITUTION, '0', 6e7, 1e7, 'one-day'), 1),
        ranked(seat(A, 'Branch X', '9001', 2e7, 5e6, 'one-day'), 2, { buyTimes3m: 86, riseRate3d: 45.35 }),
        ranked(seat(A, 'Branch Y', '9002', 0, 3e7, 'one-day', 'sell'), 1),
        // 同一个席位也在卖出榜：只留一行，卖出名次记上。
        ranked(seat(A, 'Branch X', '9001', 2e7, 5e6, 'one-day', 'sell'), 3, { buyTimes3m: 86, riseRate3d: 45.35 }),
        ranked(seat(A, INSTITUTION, '0', 0, 2e7, 'one-day', 'sell'), 2),
      ],
    ],
  ])

  it('全日席位：又买又卖的席位一行带两个名次；只在一边的另一边是 null；营业部的近三月次数与 3 日涨率照传', () => {
    const rows = dragonTigerDayRows(board, seats)
    expect(rows.map((row) => [row.seat, row.buyRank, row.sellRank, row.buyTimes3m, row.riseRate3d])).toEqual([
      [INSTITUTION, 1, null, null, null],
      ['Branch X', 2, 3, 86, 45.35],
      ['Branch Y', null, 1, null, null],
      [INSTITUTION, null, 2, null, null],
    ])
  })

  it('上榜个股：机构买入、卖出是各机构专用席位之和；席位小块带买卖额、名次与战绩', () => {
    const day = dragonTigerDayRows(board, seats)
    const [a] = dragonTigerStockRows(board, day)
    expect(a).toMatchObject({ institutionBuy: 6e7, institutionSell: 3e7, institutionNet: 3e7 })
    const x = parseSeatChips(a!.seats).find((chip) => chip.seat === 'Branch X')
    expect(x).toEqual({
      seat: 'Branch X',
      short: 'Branch X',
      kind: 'branch',
      net: 1.5e7,
      buy: 2e7,
      sell: 5e6,
      buyRank: 2,
      sellRank: 3,
      times: 86,
      rise: 45.35,
    })
  })
})
