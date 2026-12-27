// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  flowBoards,
  flowLinks,
  flowMoves,
  flowPath,
  flowSides,
  flowSlots,
  flowStocks,
  gapsIn,
  measured,
  minutesSeen,
  quoteDay,
  spanFrom,
  spanMinutes,
  spanOf,
  type FlowBoard,
} from './money-shift-model'
import { isLabelBoard } from '@katanaview/market/cn-label-boards'

/** 手里的数都写成亿，好核对。 */
const YI = 100_000_000
const board = (code: string, points: [m: number, net: number, change?: number][]): FlowBoard => ({
  code,
  name: `板块${code}`,
  trail: points.map(([m, net, change = 0]) => ({ m, net: net * YI, change })),
})
const inYi = (rows: { code: string; value: number }[]) => rows.map((row) => [row.code, Math.round(row.value / YI)])

describe('读数据', () => {
  it('流水是万元，换成元；读不出的行和点跳过', () => {
    expect(
      flowBoards([
        { code: 'a', name: '半导体', trail: '[[0,-3000,-0.5],["x",1,2],[1,4000]]' },
        { code: 'b', name: '坏的', trail: '[[0,1' },
        { code: '', name: '没代码', trail: '[]' },
      ]),
    ).toEqual([
      {
        code: 'a',
        name: '半导体',
        trail: [
          { m: 0, net: -30_000_000, change: -0.5 },
          { m: 1, net: 40_000_000, change: null },
        ],
      },
    ])
  })
  it('认得出不是题材的概念板块（新浪 2026-12-25 的真名字）', () => {
    const names = [
      '融资融券',
      '专精特新',
      '业绩预升',
      '含H股',
      '准ST股',
      '社保重仓',
      '机器人概念',
      'TOPCon',
      '固态电池',
      '华为海思',
    ]
    expect(names.filter(isLabelBoard)).toEqual(['融资融券', '专精特新', '业绩预升', '含H股', '准ST股', '社保重仓'])
  })
})

describe('框一段', () => {
  it('尾巴贴着现在走；数据还不够长时从开盘起', () => {
    expect(spanOf({ len: 30, to: null }, 100)).toEqual([70, 100])
    expect(spanOf({ len: 30, to: null }, 101)).toEqual([71, 101])
    expect(spanOf({ len: 30, to: 60 }, 100)).toEqual([30, 60])
    // 拖过的停在原地：数据多了 10 分钟，还是那一段。
    expect(spanOf({ len: 30, to: 60 }, 110)).toEqual([30, 60])
    expect(spanOf({ len: 30, to: null }, 12)).toEqual([0, 12])
    expect(spanOf({ len: 30, to: 10 }, 100)).toEqual([0, 30])
  })
  it('拖出界的夹回来，最短 3 分钟', () => {
    expect(spanFrom(-5, 20, 100)).toEqual({ len: 20, to: 20 })
    expect(spanFrom(50, 51, 100)).toEqual({ len: 3, to: 53 })
    expect(spanFrom(99, 180, 100)).toEqual({ len: 3, to: null })
  })
  it('起始看几分钟只认那几档', () => {
    expect([10, '60', 240, 45, null].map(spanMinutes)).toEqual([10, 60, 240, 30, 30])
  })
  it('断开的几段；头往后找、尾往前找，凑不出两份是 null', () => {
    const minutes = minutesSeen([
      board('a', [
        [12, 1],
        [13, 1],
        [40, 2],
      ]),
      board('b', [[41, 1]]),
    ])
    expect(minutes).toEqual([12, 13, 40, 41])
    expect(gapsIn(minutes)).toEqual([
      [0, 12],
      [13, 40],
    ])
    expect(measured(minutes, [20, 41])).toEqual([40, 41])
    expect(measured(minutes, [12, 30])).toEqual([12, 13])
    expect(measured(minutes, [20, 30])).toBeNull()
    // 从开盘框起不用等第一份快照：累计本来就从竞价算起。
    expect(measured(minutes, [0, 12])).toEqual([0, 12])
    expect(measured(minutes, [0, 5])).toBeNull()
  })
})

describe('这一段流进多少', () => {
  const boards = [
    board('a', [
      [0, 1, 0.5],
      [30, 4, 1],
      [60, 2, 1.5],
    ]),
    board('b', [
      [0, 3, 1],
      [30, 2, 0],
      [60, 9, -0.4],
    ]),
    board('c', [
      [0, -1, -1],
      [30, -6, -2],
    ]),
  ]
  const seen = minutesSeen(boards)
  it('末减初，从流进最多到流出最多；尾上没数的板块不算', () => {
    const moves = flowMoves(boards, seen, [30, 60])
    expect(inYi(moves)).toEqual([
      ['b', 7],
      ['a', -2],
    ])
    expect(moves.map((row) => Number(row.change!.toFixed(2)))).toEqual([-0.4, 0.5])
  })
  it('涨跌幅缺一头就写 null，不当成平', () => {
    const [half] = flowBoards([{ code: 'a', name: 'a', trail: '[[0,0,1],[30,500]]' }])
    expect(flowMoves([half!], minutesSeen([half!]), [0, 30])).toMatchObject([{ value: 5_000_000, change: null }])
  })
  it('名次跟前一段一样长的比：升了是正的', () => {
    // 前一段 0–30（从开盘算）：a +4、b +2、c −6。这一段 b 第一、a 第二。
    expect(flowMoves(boards, seen, [30, 60]).map((row) => row.climb)).toEqual([1, -1])
    // 前面没有一样长的一段：不写。
    expect(flowMoves(boards, seen, [0, 30]).map((row) => row.climb)).toEqual([null, null, null])
  })
  it('从开盘框起：钱从竞价算起，涨跌相对昨收', () => {
    const moves = flowMoves(boards, seen, [0, 30])
    expect(inYi(moves)).toEqual([
      ['a', 4],
      ['b', 2],
      ['c', -6],
    ])
    expect(moves[0]!.change).toBe(1)
  })
})

describe('分两边', () => {
  const moves = [9, 5, 3, 1, -2, -4].map((value, index) => ({
    code: `b${index}`,
    name: `板块${index}`,
    value: value * YI,
    change: 0,
    climb: null,
  }))
  const text = (nodes: { id: string; value: number; count: number }[]) =>
    nodes.map((node) => [node.id, Math.round(node.value / YI), node.count])
  it('行业：放不下的合成一行，差额写一行，两边一样多', () => {
    const sides = flowSides(moves, 3, true)
    expect(text(sides.into)).toEqual([
      ['b0', 9, 1],
      ['b1', 5, 1],
      ['rest', 4, 2],
    ])
    expect(text(sides.out)).toEqual([
      ['b5', 4, 1],
      ['b4', 2, 1],
      ['outside', 12, 0],
    ])
  })
  it('一边最多 room 行，差额那一行也占位', () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ ...moves[0]!, code: `x${index}`, value: -YI }))
    expect(flowSides(many, 4, true).out).toHaveLength(4)
    expect(text(flowSides([...many, { ...moves[0]!, value: 20 * YI }], 4, true).out)).toEqual([
      ['x7', 1, 1],
      ['x6', 1, 1],
      ['rest', 6, 6],
      ['outside', 12, 0],
    ])
  })
  it('概念：只给前几名，不合计', () => {
    const sides = flowSides(moves, 3, false)
    expect(text(sides.into).map(([id]) => id)).toEqual(['b0', 'b1', 'b2'])
    expect(text(sides.out).map(([id]) => id)).toEqual(['b5', 'b4'])
  })
  it('行高：先够写字再按钱分，正好铺满；粗细两边同一个比例', () => {
    const sides = flowSides(moves, 4, true)
    const slots = flowSlots(sides, 300, 18)
    for (const side of [slots.out, slots.into]) {
      expect(side.reduce((total, slot) => total + slot.height, 0)).toBeCloseTo(300)
      for (const slot of side) {
        expect(slot.height).toBeGreaterThanOrEqual(18)
        expect(slot.thick).toBeLessThanOrEqual(slot.height - 4 + 1e-6)
      }
    }
    expect(slots.into[0]!.thick / slots.into[1]!.thick).toBeCloseTo(9 / 5)
    const thick = (side: { thick: number }[]) => side.reduce((total, slot) => total + slot.thick, 0)
    expect(thick(slots.out)).toBeCloseTo(thick(slots.into))
  })
  it('连线：每一行拆出去的加起来正好是它自己的粗细', () => {
    const sides = flowSides(moves, 4, true)
    const slots = flowSlots(sides, 300, 18)
    const links = flowLinks(sides, slots)
    expect(links).toHaveLength(sides.out.length * sides.into.length)
    sides.out.forEach((node, index) => {
      const own = links.filter((link) => link.from === node.id)
      expect(own.reduce((total, link) => total + link.h0, 0)).toBeCloseTo(slots.out[index]!.thick)
    })
    sides.into.forEach((node, index) => {
      const own = links.filter((link) => link.to === node.id)
      expect(own.reduce((total, link) => total + link.h1, 0)).toBeCloseTo(slots.into[index]!.thick)
    })
    expect(flowLinks({ out: [], into: sides.into }, { out: [], into: slots.into })).toEqual([])
  })
})

describe('线和票', () => {
  it('断开的地方不连', () => {
    expect(
      flowPath(
        board('a', [
          [0, 0],
          [1, 1],
          [9, 2],
        ]).trail,
        (net) => net / YI,
      ),
    ).toBe('M0 0.0L1 1.0M9 2.0')
  })
  it('成分里上了资金榜的按主力净额排，没上榜的涨停票跟在后面，别的不列', () => {
    const members = ['1', '2', '3', '4'].map((symbol) => ({ symbol, name: `票${symbol}`, changePercent: 0.01 }))
    const flows = [
      { symbol: '2', mainNetInflow: 1 * YI },
      { symbol: '3', mainNetInflow: 5 * YI },
      { symbol: '9', mainNetInflow: 8 * YI },
    ]
    expect(
      flowStocks(members, flows, [{ symbol: '3' }, { symbol: '4' }], true).map(({ symbol, main, sealed }) => [
        symbol,
        main,
        sealed,
      ]),
    ).toEqual([
      ['3', 5 * YI, true],
      ['2', 1 * YI, false],
      ['4', null, true],
    ])
  })
  it('看往日：成分表里是今天的涨跌，不写；涨停的写那天涨停池里的涨幅', () => {
    const members = ['1', '4'].map((symbol) => ({ symbol, name: symbol, changePercent: -0.052 }))
    const pool = [{ symbol: '4', changePercent: 0.1 }]
    expect(flowStocks(members, [], pool, false).map(({ symbol, change }) => [symbol, change])).toEqual([['4', 0.1]])
    expect(flowStocks(members, [], [{ symbol: '4' }], false)[0]!.change).toBeNull()
  })
  it('只有此刻的表说的是哪个交易日：周末、09:15 之前是上一个交易日的', () => {
    const day = (time: string) => quoteDay(Date.parse(`${time}:00+08:00`))
    expect(day('2026-12-25T10:00')).toBe('2026-12-25')
    expect(day('2026-12-25T22:00')).toBe('2026-12-25')
    expect(day('2026-12-25T09:14')).toBe('2026-12-24')
    expect(day('2026-12-27T10:00')).toBe('2026-12-25')
  })
})
