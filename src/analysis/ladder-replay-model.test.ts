// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  cellAt,
  ladderAt,
  ladderCurve,
  ladderDay,
  ladderEnd,
  ladderGroups,
  replayStocks,
  spanAt,
} from './ladder-replay-model'

const DATE = '2026-12-24'
const at = (clock: string, date = DATE) => Date.parse(`${date}T${clock}+08:00`)
const row = (name: string, tier: number, status: string, more: Record<string, unknown> = {}) => ({
  symbol: name,
  name,
  tier,
  status,
  changePercent: status === 'sealed' ? 10 : 2,
  firstSealedAt: null,
  lastSealedAt: null,
  breaks: status === 'sealed' ? 0 : null,
  industry: '机器人',
  theme: null,
  ...more,
})
const event = (symbol: string, clock: string, seal: boolean, date = DATE) => ({
  symbol,
  time: at(clock, date),
  type: seal ? 'limit_up_seal' : 'limit_up_open',
})
const LADDER = [
  row('三板', 3, 'sealed', { firstSealedAt: at('09:25:00'), lastSealedAt: at('09:25:00'), sealAmount: 3e8 }),
  row('没接上', 3, 'missed'),
  row('炸了', 2, 'broken'),
  row('回封', 2, 'sealed', { firstSealedAt: at('10:00:30'), lastSealedAt: at('13:10:00'), breaks: 1, theme: '减速器' }),
  row('首板', 1, 'sealed', { firstSealedAt: at('14:00:00'), lastSealedAt: at('14:00:00'), industry: '芯片' }),
]
const BROKEN = [
  { symbol: '炸了', name: '炸了', firstSealedAt: at('10:30:00'), breaks: 1, industry: '机器人' },
  { symbol: '首板炸', name: '首板炸', firstSealedAt: at('09:40:00'), breaks: 2, industry: '芯片', changePercent: 5 },
]
const CHANGES = [
  event('首板', '14:00:00', true),
  event('首板炸', '11:00:00', false),
  event('回封', '13:10:00', true),
  event('回封', '10:20:00', false),
  event('回封', '10:00:30', true),
  event('炸了', '10:30:00', true),
  event('炸了', '10:30:40', false),
  event('首板炸', '09:40:00', true),
  event('三板', '09:25:00', true),
  event('首板', '10:00:00', false, '2026-12-23'),
]
const REASONS = [{ symbol: '三板', reasons: '人形机器人+减速器' }]
const live = replayStocks(LADDER, BROKEN, CHANGES, REASONS, DATE, 240)
const old = replayStocks(LADDER, BROKEN, [], [], DATE, 240)
const find = (stocks: typeof live, name: string) => stocks.find((stock) => stock.name === name)!
const names = (cells: { stock: { name: string } }[]) => cells.map((cell) => cell.stock.name)

describe('连板回放', () => {
  it('哪一天、到哪一分钟：以票自己的首封时刻为准，当天到 asOf，往日到收盘', () => {
    expect(ladderDay(LADDER, at('10:00:00', '2026-12-26'))).toBe(DATE)
    expect(ladderDay([], null)).toBeNull()
    expect(ladderEnd(DATE, at('10:00:00'))).toBe(30)
    expect(ladderEnd(DATE, at('10:00:00', '2026-12-26'))).toBe(240)
  })
  it('有逐笔异动：封、开、回封按分钟还原；别的日子的异动不算', () => {
    expect(find(live, '回封').marks).toEqual([
      { m: 30, sealed: true },
      { m: 50, sealed: false },
      { m: 130, sealed: true },
    ])
    expect(find(live, '首板').marks).toEqual([{ m: 180, sealed: true }])
    expect(cellAt(find(live, '回封'), 60, 240)).toMatchObject({ state: 'open', since: 50, opens: 1 })
    expect(cellAt(find(live, '回封'), 130, 240)).toMatchObject({ state: 'sealed', since: 130, opens: 1 })
    // 同一分钟封上又开：算开着。
    expect(cellAt(find(live, '炸了'), 60, 240).state).toBe('open')
  })
  it('竞价封上的没有「封板」那一笔：第一笔是开板，之前算封着', () => {
    const [stock] = replayStocks(
      [row('竞价', 2, 'sealed', { firstSealedAt: at('09:25:00') })],
      [],
      [event('竞价', '09:42:00', false), event('竞价', '09:50:00', true)],
      [],
      DATE,
      60,
    )
    expect(stock!.marks).toEqual([
      { m: 0, sealed: true },
      { m: 12, sealed: false },
      { m: 20, sealed: true },
    ])
  })
  it('没有逐笔异动：炸过的在首封与末封之间说不准，没炸过的一直封着', () => {
    expect(cellAt(find(old, '三板'), 100, 240).state).toBe('sealed')
    expect(cellAt(find(old, '回封'), 30, 240).state).toBe('sealed')
    expect(cellAt(find(old, '回封'), 60, 240).state).toBe('vague')
    expect(cellAt(find(old, '回封'), 130, 240).state).toBe('sealed')
    expect(cellAt(find(old, '炸了'), 100, 240).state).toBe('vague')
    expect(cellAt(find(old, '炸了'), 240, 240).state).toBe('open')
  })
  it('异动跟池子对不上时，最后一刻以池子为准', () => {
    const [stock] = replayStocks(
      [row('慢', 1, 'sealed', { firstSealedAt: at('09:40:00') })],
      [],
      [event('慢', '09:40:00', true), event('慢', '09:50:00', false)],
      [],
      DATE,
      60,
    )
    expect(cellAt(stock!, 59, 60).state).toBe('open')
    expect(cellAt(stock!, 60, 60).state).toBe('sealed')
  })
  it('某一分钟的梯队：封住的在一边，没封住的在另一边；首板没封过的不列', () => {
    const early = ladderAt(live, 40, 240)
    expect(early.tiers.map((tier) => [tier.tier, names(tier.sealed), names(tier.trying), tier.from])).toEqual([
      [3, ['三板'], ['没接上'], 2],
      [2, ['回封'], ['炸了'], 2],
      [1, ['首板炸'], [], null],
    ])
    expect(early).toMatchObject({ sealed: 3, open: 0, rate: 1, again: { done: 2, from: 4 }, held: 2 })
    expect(early.top).toEqual({ tier: 3, names: ['三板'] })
    const close = ladderAt(live, 240, 240)
    expect(close).toMatchObject({ sealed: 3, open: 2, rate: 0.6, held: 3 })
    expect(names(close.tiers[2]!.trying)).toEqual(['首板炸'])
    expect(ladderAt([], 100, 240)).toMatchObject({ tiers: [], rate: null, top: null })
  })
  it('每分钟的只数跟那一分钟的梯队一致', () => {
    const curve = ladderCurve(live, 240)
    for (const m of [0, 40, 60, 95, 130, 240]) {
      const moment = ladderAt(live, m, 240)
      expect([curve.sealed[m], curve.open[m]]).toEqual([moment.sealed, moment.open])
    }
  })
  it('按行业、按题材数：封住与开着分开；一只票几个题材就数几次，没写题材的不算', () => {
    const close = ladderAt(live, 240, 240)
    expect(ladderGroups(close, 'industry')).toEqual([
      { name: '机器人', sealed: 2, open: 1 },
      { name: '芯片', sealed: 1, open: 1 },
    ])
    expect(ladderGroups(close, 'theme')).toEqual([
      { name: '减速器', sealed: 2, open: 0 },
      { name: '人形机器人', sealed: 1, open: 0 },
    ])
  })
  it('几天几板：跟连板数一个意思的不写；最后没封住、当时封着的多算今天这一板', () => {
    const stocks = replayStocks(
      [
        row('甲', 2, 'sealed', { statDays: 2, statCount: 2, firstSealedAt: at('09:40:00') }),
        row('乙', 1, 'sealed', { statDays: 5, statCount: 3, firstSealedAt: at('09:40:00') }),
        row('丙', 6, 'broken', { statDays: 7, statCount: 5 }),
      ],
      [],
      [event('丙', '10:00:00', true), event('丙', '14:00:00', false)],
      [],
      DATE,
      240,
    )
    const span = (index: number, m: number) => spanAt(cellAt(stocks[index]!, m, 240))
    expect(span(0, 60)).toBeNull()
    expect(span(1, 60)).toEqual({ days: 5, boards: 3 })
    // 09:40 才封上：之前不写，那是后来的事。
    expect(span(1, 5)).toBeNull()
    expect(span(2, 60)).toEqual({ days: 7, boards: 6 })
    expect(span(2, 240)).toEqual({ days: 7, boards: 5 })
  })
})
