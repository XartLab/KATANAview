// SPDX-License-Identifier: AGPL-3.0-only
// 「涨停还剩几只」的纯计算：每分钟谁挂着、谁掉了、哪一分钟没存到。
import { describe, expect, it } from 'vite-plus/test'
import {
  countsOf,
  goneAt,
  holdGroupOf,
  holdStocks,
  momentOf,
  recordedOf,
  showOf,
  sidesOf,
  stateAt,
  weightOf,
} from './auction-hold-model'

const row = (symbol: string, trail: unknown, floatMarketCap: number | null = 1e9) => ({
  symbol,
  name: symbol,
  floatMarketCap,
  trail: typeof trail === 'string' ? trail : JSON.stringify(trail),
  minutes: '[0,2,3]',
})
// 第 1 分钟没存到。甲一直在，乙第 2 分钟后掉了，丙第 3 分钟才来，丁最后卖的多。
const queue = [
  row('乙', [
    [0, 10, 900],
    [2, 10, 800],
  ]),
  row('甲', [
    [0, 10, 500],
    [2, 10, 400],
    [3, 20, 300],
  ]),
  row('丙', [[3, 5, 700]]),
  row('丁', [
    [2, 5, 1],
    [3, 5, -50],
  ]),
  row('坏', '不是 JSON'),
]
const stocks = holdStocks(queue, [{ symbol: '甲', prevStreak: 4 }, { symbol: '乙' }], null)

describe('涨停还剩几只', () => {
  it('排法：最后还在的在前，按没撮合的买单占流通排；读不出来的不要；昨天几板接上', () => {
    expect(stocks.map((stock) => [stock.name, stock.boards])).toEqual([
      ['丙', 0],
      ['甲', 4],
      ['丁', 0],
      ['乙', 1],
    ])
    expect(weightOf(stocks[0]!, 3)).toBeCloseTo(7e-7)
    expect(weightOf({ ...stocks[0]!, cap: null }, 3)).toBe(0)
    expect(stocks.every((stock) => stock.after === null)).toBe(true)
  })

  it('没存到的那一分钟不当成都掉了；存到了、谁都不在的是都掉了', () => {
    const recorded = recordedOf(queue)
    expect(recorded).toEqual([0, 2, 3])
    expect(countsOf(stocks, recorded)).toEqual([
      { minute: 0, on: 2, stay: 1 },
      { minute: 2, on: 3, stay: 2 },
      { minute: 3, on: 3, stay: 3 },
    ])
    const gone = stocks.find((stock) => stock.name === '乙')!
    expect([stateAt(gone, 2), stateAt(gone, 3)]).toEqual(['on', 'gone'])
    expect([goneAt(gone, 2, recorded), goneAt(gone, 3, recorded)]).toEqual([null, 3])
    expect(stateAt(stocks[0]!, 2)).toBe('wait')
    const empty = recordedOf(queue.map((item) => ({ ...item, minutes: '[0,2,3,4]' })))
    expect(countsOf(stocks, empty).at(-1)).toEqual({ minute: 4, on: 0, stay: 0 })
    expect(goneAt(stocks[0]!, 4, empty)).toBe(4)
    expect([recordedOf([]), recordedOf([{ minutes: '坏' }]), recordedOf([{ minutes: '[1,99,"x"]' }])]).toEqual([
      [],
      [],
      [1],
    ])
  })

  it('这一分钟：走了几只、新来几只；卖的多的不算进没撮合的买单', () => {
    expect(momentOf(stocks, recordedOf(queue), 3)).toEqual({ on: 3, gone: 1, came: 2, rest: 1000 })
    expect(momentOf([], [], 0)).toEqual({ on: 0, gone: 0, came: 0, rest: 0 })
  })

  it('开盘以后封住没有：知道今天封住了谁才写', () => {
    const known = holdStocks(queue, [], [{ symbol: '甲' }])
    expect(Object.fromEntries(known.map((stock) => [stock.name, stock.after]))).toEqual({
      甲: true,
      乙: false,
      丙: false,
      丁: false,
    })
    // 一只都没封住，也是知道了；null 才是还不知道。
    expect(holdStocks(queue, [], []).every((stock) => stock.after === false)).toBe(true)
    expect(holdStocks(queue, null, null).every((stock) => stock.after === null && stock.boards === null)).toBe(true)
  })

  it('涨停池不收 ST：不在池子里写不知道，不写昨天没涨停、开盘后没封住', () => {
    const [st, plain] = [row('600265', [[0, 1, 9]]), row('600266', [[0, 1, 8]])]
    const both = holdStocks([{ ...st, name: '*ST景谷' }, plain], [{ symbol: '1', prevStreak: 1 }], [])
    expect(both.map((stock) => [stock.boards, stock.after])).toEqual([
      [null, null],
      [0, false],
    ])
  })

  it('两张表认票自己带的时刻：开盘前的是上一个交易日的，不当成今天的', () => {
    const at = (text: string) => Date.parse(`${text}:00+08:00`)
    const [today, day] = [at('2026-12-25T09:31'), '2026-12-25']
    const ladder = (firstSealedAt: number) => [
      { symbol: '甲', status: 'sealed', tier: 2, firstSealedAt },
      { symbol: '乙', status: 'missed', tier: 3 },
    ]
    const prev = (prevSealedAt: number) => [{ symbol: '甲', prevStreak: 1, prevSealedAt }]
    // 开盘前：prev 说的是前天，昨天几板看梯队。
    const early = sidesOf(prev(at('2026-12-23T10:00')), ladder(at('2026-12-24T10:00')), at('2026-12-25T09:20'), day)
    expect(early).toEqual({ prev: [{ symbol: '甲', prevStreak: 2 }], after: null })
    // 开盘后：各看各的，只有封住的算封住。
    const [yesterday, now] = [prev(at('2026-12-24T10:00')), ladder(at('2026-12-25T09:25'))]
    expect(sidesOf(yesterday, now, today, day)).toEqual({ prev: yesterday, after: [now[0]] })
    // 9:25 撮合完、还没到 9:30：不说「开盘后没封住」。
    expect(sidesOf(yesterday, now, at('2026-12-25T09:27'), day).after).toBeNull()
    // 哪张都对不上日子、或没取到：不知道。
    expect(sidesOf(prev(at('2026-12-23T10:00')), [], null, day)).toEqual({ prev: null, after: null })
    expect(sidesOf(yesterday, now, today, '')).toEqual({ prev: null, after: null })
  })

  it('分组与参数', () => {
    expect([null, 0, 1, 2, 3, 9].map(holdGroupOf)).toEqual([-1, 0, 1, 2, 3, 3])
    expect([showOf('on'), showOf('gone'), showOf('x')]).toEqual(['on', 'gone', 'all'])
  })
})
