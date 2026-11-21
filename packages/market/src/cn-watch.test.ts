// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BOARD_SURGE_PERCENT, createCnDetector, ROCKET_MIN_PERCENT } from './cn-watch'
import type { DatasetRow } from './wire/dataset'

/** 北京时间的一刻。 */
const at = (clock: string, date = '2026-10-21') => Date.parse(`${date}T${clock}+08:00`)

const change = (type: string, symbol: string, clock: string, changePercent = 10, date?: string): DatasetRow => ({
  time: at(clock, date),
  symbol: `${symbol}.XSHG`,
  name: `票${symbol}`,
  type,
  group: 'price',
  price: 12.34,
  changePercent,
  volume: null,
  amount: null,
  detail: '',
})
const board = (code: string, changePercent: number): DatasetRow => ({ code, name: `板块${code}`, changePercent })

/** 上游的顺序：最新的在前。 */
const newestFirst = (rows: DatasetRow[]) => [...rows].sort((a, b) => (b.time as number) - (a.time as number))

describe('A 股异动探测（#2236）', () => {
  it('涨停 → 炸板 → 回封：一段一段喂进来，按发生的次序各出一条，回封认得出是同一只打开过又封回', () => {
    const detector = createCnDetector()
    const now = at('10:00')
    expect(detector.poll({ changes: [], boards: [], now })).toEqual([])

    const seal = change('limit_up_seal', '600519', '10:15')
    const first = detector.poll({ changes: [seal], boards: [], now: at('10:16') })
    expect(first.map((event) => [event.kind, event.code, event.subject])).toEqual([
      ['limit_up', 'cn.limit_up', '600519.XSHG'],
    ])
    expect(first[0]).toMatchObject({ name: '票600519', at: at('10:15'), price: 12.34, changePercent: 10 })

    const open = change('limit_up_open', '600519', '10:30', 8.6)
    const second = detector.poll({ changes: newestFirst([seal, open]), boards: [], now: at('10:31') })
    expect(second.map((event) => event.kind)).toEqual(['limit_broken'])

    const reseal = change('limit_up_seal', '600519', '10:45')
    const third = detector.poll({ changes: newestFirst([seal, open, reseal]), boards: [], now: at('10:46') })
    expect(third.map((event) => event.kind)).toEqual(['resealed'])
    expect(third[0].code).toBe('cn.resealed')
  })

  it('一次取到整段（涨停、炸板、回封都在这一轮里）：按时间先后出三条', () => {
    const detector = createCnDetector()
    detector.poll({ changes: [], boards: [], now: at('10:00') })
    const rows = newestFirst([
      change('limit_up_seal', '600519', '10:15'),
      change('limit_up_open', '600519', '10:30'),
      change('limit_up_seal', '600519', '10:45'),
    ])
    expect(detector.poll({ changes: rows, boards: [], now: at('10:46') }).map((event) => event.kind)).toEqual([
      'limit_up',
      'limit_broken',
      'resealed',
    ])
  })

  it('同一条异动再取到不重复出；第一次取到的只记下、不出（服务晚开，早上的涨停不当新消息）', () => {
    const detector = createCnDetector()
    const rows = [change('limit_up_seal', '600519', '09:40'), change('limit_up_open', '000001', '09:50', 7)]
    expect(detector.poll({ changes: rows, boards: [board('BK1', 5)], now: at('10:00') })).toEqual([])
    expect(detector.poll({ changes: rows, boards: [board('BK1', 5)], now: at('10:01') })).toEqual([])
    // 基线里的炸板记着：之后这只封回来，认得是回封。
    const reseal = change('limit_up_seal', '000001', '10:20')
    expect(detector.poll({ changes: [...rows, reseal], boards: [], now: at('10:21') }).map((e) => e.kind)).toEqual([
      'resealed',
    ])
  })

  it('封回来要在打开的同一天：昨天炸了板、今天封涨停是涨停，不是回封', () => {
    const detector = createCnDetector()
    const yesterday = change('limit_up_open', '600519', '14:30', 8, '2026-10-20')
    detector.poll({ changes: [yesterday], boards: [], now: at('09:00') })
    const today = change('limit_up_seal', '600519', '09:40')
    expect(detector.poll({ changes: [yesterday, today], boards: [], now: at('09:41') }).map((e) => e.kind)).toEqual([
      'limit_up',
    ])
  })

  it(`快速拉升：上游「火箭发射」且涨幅不低于 ${ROCKET_MIN_PERCENT}%；别的类型（大单、跳空……）不认`, () => {
    const detector = createCnDetector()
    detector.poll({ changes: [], boards: [], now: at('09:30') })
    const rows = [
      change('rocket_launch', '300750', '09:45', ROCKET_MIN_PERCENT),
      change('rocket_launch', '300751', '09:46', ROCKET_MIN_PERCENT - 0.01),
      change('large_buy', '300752', '09:47', 6),
      change('gap_up', '300753', '09:48', 6),
    ]
    const events = detector.poll({ changes: newestFirst(rows), boards: [], now: at('09:49') })
    expect(events.map((event) => [event.kind, event.subject])).toEqual([['rocket', '300750.XSHG']])
  })

  it(`板块异动：涨跌幅首次到 ${BOARD_SURGE_PERCENT}% 出一条，当天不再出；换一天再出；第一次取到的板块只记下`, () => {
    const detector = createCnDetector()
    detector.poll({ changes: null, boards: [board('BK1', 4), board('BK2', 1)], now: at('09:35') })
    const rising = [board('BK1', 4.5), board('BK2', BOARD_SURGE_PERCENT), board('BK3', 2.9)]
    const first = detector.poll({ changes: null, boards: rising, now: at('10:00') })
    expect(first.map((event) => [event.kind, event.subject, event.changePercent])).toEqual([
      ['board', 'BK2', BOARD_SURGE_PERCENT],
    ])
    expect(detector.poll({ changes: null, boards: rising, now: at('10:01') })).toEqual([])
    const nextDay = detector.poll({ changes: null, boards: [board('BK2', 4)], now: at('10:00', '2026-10-22') })
    expect(nextDay.map((event) => event.subject)).toEqual(['BK2'])
  })

  it('一张表取不到（null）不影响另一张；取到之前不算基线：后来第一次取到才只记下', () => {
    const detector = createCnDetector()
    expect(detector.poll({ changes: null, boards: [board('BK1', 5)], now: at('09:35') })).toEqual([])
    const seal = change('limit_up_seal', '600519', '09:40')
    // 个股异动这是第一次取到：记下、不出。
    expect(detector.poll({ changes: [seal], boards: null, now: at('09:41') })).toEqual([])
    const next = change('limit_up_seal', '000001', '09:50')
    expect(detector.poll({ changes: [seal, next], boards: null, now: at('09:51') }).map((e) => e.subject)).toEqual([
      '000001.XSHG',
    ])
  })

  it('认不得的行（没有时间或品种）跳过，不抛', () => {
    const detector = createCnDetector()
    detector.poll({ changes: [], boards: [], now: at('09:30') })
    const junk: DatasetRow = { time: null, symbol: '', name: '', type: 'limit_up_seal' }
    expect(detector.poll({ changes: [junk], boards: [{ code: '', changePercent: 9 }], now: at('09:31') })).toEqual([])
  })
})
