// SPDX-License-Identifier: AGPL-3.0-only
// 「轮到谁」的纯计算：谁接到棒、抖一下不算断、没人领就空着、跟进去的结果只用认出来以后的数。
import { describe, expect, it } from 'vite-plus/test'
import {
  changeAt,
  gainPath,
  holdMinutes,
  limitUpMarks,
  relayAnswer,
  relayLanes,
  relayLegs,
  relayOrder,
  type RelayLane,
} from './board-relay-model'

const lane = (code: string, leads: [number, number][], change: (m: number) => number = () => 0): RelayLane => ({
  code,
  name: code,
  leads,
  flow: null,
  trail: Array.from({ length: 61 }, (_, m) => ({ m, change: change(m), gain: 1 })),
})

describe('一棒一棒', () => {
  it('领够 hold 分钟才算，这一棒从开始领的那一分钟算起', () => {
    const lanes = [lane('A', [[1, 10]]), lane('B', [[11, 13]]), lane('C', [[14, 30]])]
    expect(relayLegs(lanes, 5, 60)).toEqual([
      { code: 'A', from: 1, seen: 5, to: 10 },
      { code: 'C', from: 14, seen: 18, to: 30 },
    ])
    expect(relayLegs(lanes, 3, 60).map((leg) => leg.code)).toEqual(['A', 'B', 'C'])
  })

  it('中间被抢走一两分钟不算断；断久了要重新领够', () => {
    expect(
      relayLegs(
        [
          lane('A', [
            [1, 6],
            [9, 20],
            [30, 32],
            [40, 50],
          ]),
          lane('B', [[7, 8]]),
        ],
        5,
        60,
      ),
    ).toEqual([
      { code: 'A', from: 1, seen: 5, to: 20 },
      // 中间没别人领够：棒还在它手里，空的那段照样空着，认出来的时刻沿用第一次的。
      { code: 'A', from: 40, seen: 5, to: 50, again: true },
    ])
  })

  it('两个板块轮流第一：棒子不重叠', () => {
    const odd = lane(
      'A',
      [1, 2, 3, 4, 5, 7, 9, 11, 13].map((m): [number, number] => [m, m]),
    )
    const even = lane(
      'B',
      [6, 8, 10, 12, 14, 15, 16].map((m): [number, number] => [m, m]),
    )
    const legs = relayLegs([odd, even], 5, 60)
    expect(legs).toEqual([
      { code: 'A', from: 1, seen: 5, to: 5 },
      { code: 'B', from: 6, seen: 14, to: 16 },
    ])
  })

  it('往回拖：只用那一刻以前的', () => {
    const lanes = [lane('A', [[1, 10]]), lane('B', [[11, 30]])]
    expect(relayLegs(lanes, 5, 14)).toEqual([{ code: 'A', from: 1, seen: 5, to: 10 }])
    expect(relayLegs(lanes, 5, 15).at(-1)).toEqual({ code: 'B', from: 11, seen: 15, to: 15 })
  })
})

describe('跟进去怎样', () => {
  // A 认出来时（5 分）涨到 5，之后每分钟掉 0.1；B 认出来时（15 分）涨到 1，之后每分钟涨 0.1。
  const lanes = [
    lane('A', [[1, 10]], (m) => (m <= 5 ? m : 5 - (m - 5) * 0.1)),
    lane('B', [[11, 30]], (m) => (m <= 15 ? 1 : 1 + (m - 15) * 0.1)),
  ]

  it('从认出来那一分钟算起，不从开始领那一分钟算：认出来以前涨的不算自己的', () => {
    const answer = relayAnswer(lanes, relayLegs(lanes, 5, 30), 30)
    expect(answer.now).toEqual({ code: 'B', minutes: 20 })
    expect(answer.usual).toBe(10)
    expect(answer.toNext.total).toBe(1)
    expect(answer.toNext.up).toBe(0)
    expect(answer.toNext.mean).toBeCloseTo(-1)
    expect(answer.toEnd.total).toBe(2)
    expect(answer.toEnd.up).toBe(1)
    expect(answer.toEnd.mean).toBeCloseTo((-2.5 + 1.5) / 2)
  })

  it('最后一棒早就停了：现在没人领', () => {
    const answer = relayAnswer(lanes, relayLegs(lanes, 5, 60), 60)
    expect(answer.now).toBeNull()
    expect(answer.usual).toBe(15)
  })

  it('断了又是它自己接上：算一棒，不算它把棒传给了自己', () => {
    const again = [
      lane(
        'A',
        [
          [1, 10],
          [20, 30],
        ],
        (m) => m * 0.1,
      ),
      lane('B', [[31, 60]], (m) => m * 0.2),
    ]
    const answer = relayAnswer(again, relayLegs(again, 5, 60), 60)
    expect(answer.legs).toBe(2)
    expect(answer.usual).toBe(21)
    // 5 分认出 A，35 分认出 B 时走：30 分钟涨 3。
    expect(answer.toNext).toEqual({ total: 1, up: 1, mean: expect.closeTo(3) as number })
    expect(answer.toEnd.total).toBe(2)
  })

  it('一棒都没有', () => {
    expect(relayAnswer(lanes, [], 60)).toEqual({
      now: null,
      legs: 0,
      usual: null,
      toNext: { total: 0, up: 0, mean: null },
      toEnd: { total: 0, up: 0, mean: null },
    })
  })
})

describe('画法要的', () => {
  it('行：接过棒的按先后，没接过的跟在后面', () => {
    const lanes = [lane('X', []), lane('B', [[11, 30]]), lane('A', [[1, 10]])]
    expect(relayOrder(lanes, relayLegs(lanes, 5, 60), 60).map((item) => item.code)).toEqual(['A', 'B', 'X'])
  })

  it('往回拖：没接过棒的按那一刻涨得多少排，不泄露后来谁接棒', () => {
    const rising = (code: string, leads: [number, number][], gain: (m: number) => number): RelayLane => ({
      ...lane(code, leads),
      trail: Array.from({ length: 61 }, (_, m) => ({ m, change: 0, gain: m === 0 ? null : gain(m) })),
    })
    // 数据集按谁先领给：A、B、C。10 分时只有 A 接过棒，C 涨得比 B 多，虽然后来先接棒的是 B。
    const lanes = [
      rising('A', [[1, 10]], () => 3),
      rising('B', [[11, 30]], (m) => (m <= 10 ? 0.1 : 5)),
      rising('C', [[31, 60]], (m) => (m <= 30 ? 1 : 6)),
    ]
    expect(relayOrder(lanes, relayLegs(lanes, 5, 10), 10).map((item) => item.code)).toEqual(['A', 'C', 'B'])
    expect(relayOrder(lanes, relayLegs(lanes, 5, 60), 60).map((item) => item.code)).toEqual(['A', 'B', 'C'])
  })

  it('快照断开的那段：不拿断开之前的涨跌顶上，跟进去的结果不数它，次序排在取到的后面', () => {
    const all = lane('A', [[1, 10]], (m) => m)
    const holed = (code: string, change: number): RelayLane => ({
      ...lane(code, [], () => change),
      trail: lane(code, [], () => change).trail.filter((point) => point.m < 20 || point.m > 40),
    })
    const lanes = [{ ...holed('B', 9), leads: [[11, 19]] as [number, number][] }, all, holed('C', 9), lane('D', [])]
    expect([19, 21, 22, 40, 41].map((m) => changeAt(lanes[0], m))).toEqual([9, 9, null, null, 9])
    const legs = relayLegs(lanes, 5, 30)
    // A 拿到 30 分是 +25；B 那一刻没取到，不数。
    expect(relayAnswer(lanes, legs, 30).toEnd).toEqual({ total: 1, up: 1, mean: 25 })
    expect(relayOrder(lanes, legs, 30).map((item) => item.code)).toEqual(['A', 'B', 'D', 'C'])
    expect(relayOrder(lanes, legs, 45).map((item) => item.code)).toEqual(['A', 'B', 'C', 'D'])
  })

  it('11:30 与 13:00 是同一个交易分钟：先开始领的在前，下午的接下去', () => {
    const lanes = [lane('B', [[120, 130]]), lane('A', [[100, 120]])]
    expect(relayLegs(lanes, 5, 130).map((leg) => [leg.code, leg.from, leg.to])).toEqual([
      ['A', 100, 119],
      ['B', 120, 130],
    ])
  })

  it('面：跌的贴底，算不出的分钟断开', () => {
    const path = gainPath(
      [
        { m: 0, change: 0, gain: null },
        { m: 1, change: 1, gain: 1 },
        { m: 2, change: 0, gain: -1 },
        { m: 9, change: 2, gain: 2 },
      ],
      2,
    )
    expect(path).toBe('M1 19L1 10.00L2 19.00L3 19.00L3 19ZM9 19L9 1.00L10 1.00L10 19Z')
  })

  it('读不出的行与点跳过；门槛设坏了用起始值', () => {
    expect(relayLanes([{ code: 'A', name: '甲', leads: '[[1,2],["x",3]]', trail: '坏的', netInflow: 1 }, {}])).toEqual([
      { code: 'A', name: '甲', leads: [[1, 2]], trail: [], flow: 1 },
    ])
    expect([holdMinutes('8'), holdMinutes(12), holdMinutes('x'), holdMinutes(1), holdMinutes(undefined)]).toEqual([
      8, 12, 5, 5, 5,
    ])
  })

  it('涨停点：只收成分里在涨停池的，按首封先后', () => {
    const at = (hhmm: string) => Date.parse(`2026-12-24T${hhmm}:00+08:00`)
    expect(
      limitUpMarks(
        [{ symbol: '1' }, { symbol: '2' }, { symbol: '3' }],
        [
          { symbol: '2', name: '乙', firstSealedAt: at('13:05'), streak: 2 },
          { symbol: '9', name: '外', firstSealedAt: at('09:31'), streak: 1 },
          { symbol: '1', name: '甲', firstSealedAt: at('09:25'), streak: 1 },
        ],
      ).map((mark) => [mark.name, mark.m, mark.clock]),
    ).toEqual([
      ['甲', 0, '09:25'],
      ['乙', 125, '13:05'],
    ])
  })
})
