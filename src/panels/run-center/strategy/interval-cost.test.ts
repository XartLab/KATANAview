// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, Trade, TradeCoverage } from '@katanaview/chart'
import { expect, it } from 'vite-plus/test'
import type { CostFill } from './execution-cost'
import { costBreakdown, intervalMismatch, intervalSnapshot, readInterval, type WindowSpec } from './interval-cost'

const w: WindowSpec = { instrument: '600000.XSHG', start: 10, end: 50, side: 'buy', limit: '100' }
const coverage: TradeCoverage = { from: 10, rest: 'complete', gaps: [] }
const quote = (bid: number) => ({ bid, ask: bid + 2, bidSize: 100, askSize: 100 })
const print: Trade = {
  id: 'match',
  price: 100,
  time: 30,
  amount: 100,
  side: 'buy',
  before: quote(97),
  after: quote(98),
}
const tape = [{ ...print, id: 'first', time: 10, price: 99 }, print, { ...print, id: 'outside', time: 50, price: 103 }]
const fill: CostFill = {
  key: 'fill',
  tradeId: print.id,
  order: 'child',
  instrument: w.instrument,
  side: 'buy',
  time: 30,
  qty: '100',
  price: '100',
  fees: [{ kind: 'commission', currency: 'CNY', amount: '5' }],
  bench: { price: '96', basis: 'mid', time: 10, dataTime: 10 },
  spec: { kind: 'stock', contractSize: '1', quote: 'CNY' },
}

it('仅完整且无缺口的本品种档案生成正式基准，保留限价外明细', () => {
  const result = intervalSnapshot(w, tape, coverage)
  expect(result.bench).toMatchObject({ vwap: '99.5', twap: '99.5', count: 2, excluded: 1 })
  expect(result.tape.map((t) => t.eligible)).toEqual([true, true, false])
  expect(intervalSnapshot({ ...w, side: 'sell' }, tape, coverage).bench?.vwap).toBe('101.5')
  expect(intervalSnapshot(w, [tape[2]], coverage)).toMatchObject({ bench: null, count: 0, excluded: 1 })
  expect(intervalSnapshot(w, [print, { ...print, id: 'bad', price: NaN }], coverage)).toMatchObject({
    bench: null,
    count: 1,
    invalid: 1,
  })
})

it('缺档、留存不足、无覆盖接口、覆盖查询失败都继续读逐笔，不发布基准', async () => {
  const gap = { from: 12, to: 15, lost: true }
  const cases: Datafeed['getTradeCoverage'][] = [
    undefined,
    async () => null,
    async () => {
      throw Error('coverage')
    },
    async () => ({ ...coverage, rest: 'end' }),
    async () => ({ ...coverage, rest: 'filling' }),
    async () => ({ ...coverage, from: 11 }),
    async () => ({ ...coverage, rest: 'lost', lost: gap }),
    async () => ({ ...coverage, gaps: [gap] }),
  ]
  for (const getTradeCoverage of cases) {
    const feed: Datafeed = {
      getTradeCoverage,
      getTrades: async ({ symbol, start, end }) => {
        expect([symbol, start, end]).toEqual([w.instrument, w.start, w.end])
        return tape
      },
      getBars: async () => [],
      subscribeBars: () => () => {},
    }
    const observation = await readInterval(feed, w, new AbortController().signal)
    expect(observation).toMatchObject({ verified: false, count: 2, excluded: 1, bench: null })
    expect(observation?.tape).toHaveLength(3)
  }
})

it('缺档仍能核对成交，分解小计只含完整匹配项，缺到达价时保留可核实的冲击和价差', () => {
  const partial = intervalSnapshot(w, tape, null)
  const result = costBreakdown(
    [fill, { ...fill, tradeId: 'first', time: 10, price: '99', bench: null }, { ...fill, tradeId: 'other' }],
    partial.trades,
  )
  expect(result).toMatchObject({ matched: 1, currency: 'CNY', totals: { wait: '200', impact: '100', spread: '100' } })
  expect(result.entries[1].parts).toMatchObject({ missing: 'arrival', wait: null, impact: '100', spread: '0' })
  expect(result.entries[2].parts.missing).toBe('print')
  expect(costBreakdown([fill], [{ ...print, after: undefined }]).entries[0].parts).toMatchObject({
    wait: '200',
    impact: null,
    spread: null,
    missing: 'book',
  })
})

it('订单数量、合约、时段、方向和规格都可核对才允许计算偏差', () => {
  expect(intervalMismatch(w, [fill], '100')).toBeNull()
  expect(intervalMismatch(w, [fill], '200')).toBe('quantity')
  expect(intervalMismatch(w, [], '0')).toBe('empty')
  for (const patch of [{ time: 51 }, { time: null }, { side: 'sell' as const }, { instrument: '000001.XSHE' }])
    expect(intervalMismatch(w, [{ ...fill, ...patch }], '100')).toBe('window')
  expect(intervalMismatch(w, [{ ...fill, spec: null }], '100')).toBe('spec')
})
