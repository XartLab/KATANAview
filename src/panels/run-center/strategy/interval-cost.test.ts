// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, Trade, TradeCoverage } from '@katanaview/chart'
import { expect, it } from 'vite-plus/test'
import type { CostFill } from './execution-cost'
import { compareBenchmarks } from './strategy-benchmarks'
import { executionPhases } from './limit-cost'
import { quotedDistribution } from './quoted-depth'
import { costHistory } from './execution-scenarios'
import { executionRows } from './execution-monitor'
import type { BoardOrder } from './types'
import {
  compareDepth,
  observeLimit,
  costBreakdown,
  realizedSpread,
  spreadTotals,
  orderCost,
  orderMismatch,
  intervalMismatch,
  intervalSnapshot,
  readInterval,
  orderWindow,
  executionList,
  tradesSinceReport,
  volumeParticipation,
  fillMarkout,
  markoutWindow,
  readMarkoutBook,
  readExecutionBook,
  priceFromBook,
  type WindowSpec,
} from './interval-cost'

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

it('限价分组核对执行期内对手价。成交价越界不能直接判定订单受限', () => {
  // 末笔成交价 103，限价 100。执行期内记录的卖一均不超过 100，不能用 103 判为受限。
  const buy = intervalSnapshot(w, tape, coverage)
  expect(observeLimit(buy, null)).toEqual({ kind: 'sampled' })
  const sell = intervalSnapshot({ ...w, side: 'sell' }, tape, coverage)
  expect(observeLimit(sell, null)).toMatchObject({
    kind: 'blocked',
    time: 10,
    side: 'sell',
    price: '98',
    limit: '100',
    moment: 'after',
  })
  const first = {
    instrument: w.instrument,
    time: w.start,
    quote: quote(99),
    mid: '100',
    asks: [{ price: 101, amount: 100 }],
    bids: [{ price: 99, amount: 100 }],
  }
  expect(observeLimit(buy, first)).toMatchObject({
    kind: 'blocked',
    time: 10,
    price: '101',
    limit: '100',
    moment: 'start',
  })
  expect(observeLimit(buy, { ...first, instrument: 'another' }).kind).toBe('sampled')
  expect(observeLimit(buy, { ...first, time: 9 }).kind).toBe('sampled')
  expect(observeLimit(intervalSnapshot({ ...w, limit: null }, tape, coverage), first).kind).toBe('market')
  expect(observeLimit(intervalSnapshot(w, tape, null), first).kind).toBe('unknown')
  const bare = { ...print, after: undefined, before: undefined }
  const outside = [
    { ...bare, time: w.start, before: quote(120) },
    { ...bare, id: 'end', time: w.end, after: quote(130) },
  ]
  expect(observeLimit(intervalSnapshot(w, outside, coverage), null).kind).toBe('unknown')
  expect(
    observeLimit(intervalSnapshot(w, [{ ...bare, before: { ...quote(112), askSize: 0 } }], coverage), null).kind,
  ).toBe('unknown')
})

it('执行期间改价从回报后生效。同毫秒无法核实时不分类', () => {
  const revised = { ...w, changes: [{ time: 25, limit: '98' }] }
  expect(observeLimit(intervalSnapshot(revised, [print], coverage), null)).toMatchObject({
    kind: 'blocked',
    time: 30,
    price: '99',
    limit: '98',
    moment: 'before',
  })
  expect(observeLimit(intervalSnapshot(revised, [{ ...print, time: 25 }], coverage), null).kind).toBe('unknown')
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

const baseOrder: BoardOrder = {
  clientOrderId: 'p',
  strategyId: 'A',
  instrumentId: w.instrument,
  orderSide: 'BUY',
  venueOrderId: null,
  orderType: 'LIMIT',
  orderStatus: 'FILLED',
  quantity: '100',
  filledQty: '100',
  price: '100',
  avgPx: '100',
  triggerPrice: null,
  reduceOnly: false,
  planId: null,
  role: null,
  tsLast: w.end,
  submittedAt: w.start,
  ackAt: w.start + 1,
}
const market = [tape[0], print, { ...tape[2], amount: 200 }]

it('引擎在途改价按计划生效时刻分段，不能以最新价格倒算历史，缺版本或价格冲突则拒绝', () => {
  const versions = [
    { version: 1, limit: '99', effectiveAt: 9 },
    { version: 2, limit: '100', effectiveAt: 25 },
  ].map((revision) => ({
    ...revision,
    start: 10,
    end: 80,
    totalQty: '100',
    slices: [{ no: 1, qty: '100', clientOrderId: 'c', start: 10, end: 80 }],
  }))
  const order: BoardOrder = {
    ...baseOrder,
    planId: 'p',
    orderStatus: 'PARTIALLY_FILLED',
    filledQty: '10',
    planVersion: 2,
    executionPlan: { id: 'p', account: 'a', asOf: 55, versions, events: [] },
  }
  const read = () => {
    const rows = executionRows([order], 100, null)
    return orderWindow(rows, rows[0], 75)
  }
  expect(read()).toMatchObject({ limit: '99', end: 55, changes: [{ time: 25, limit: '100' }] })
  expect(intervalSnapshot(read()!, [{ ...print, id: 'before', time: 20 }, print], coverage)).toMatchObject({
    count: 1,
    excluded: 1,
  })
  versions[1].version = 3
  expect(read()).toBeNull()
  versions[1].version = 2
  versions[1].limit = '101'
  expect(read()).toBeNull()
})

it('在途子单同时核对母子限价，子单改价时间并列或母单缺失不推算', () => {
  const active = { ...baseOrder, orderStatus: 'ACCEPTED', filledQty: '0' }
  const late = [
    { ...print, id: 'a', time: 60, price: 98 },
    { ...print, id: 'b', time: 61, price: 99 },
    { ...print, id: 'c', time: 62, price: 101 },
  ]
  const result = (patch: Partial<BoardOrder>) => {
    const rows = executionRows(
      [active, { ...active, clientOrderId: 'child', parentClientId: 'p', price: '98', ...patch }],
      100,
      null,
    )
    const snapshot = intervalSnapshot(orderWindow(rows, rows[1], 65)!, late, coverage)
    expect(tradesSinceReport(snapshot, rows[1])).toBeNull()
    return tradesSinceReport(snapshot, rows[1], rows)
  }
  expect(result({})).toEqual({ total: 3, eligible: 1 })
  expect(result({ price: '102' })).toEqual({ total: 3, eligible: 2 })
  expect(result({ amended: true })).toBeNull()
  expect(result({ amended: true, amendments: [{ time: 61, note: 'price 100 → 98' }] })).toBeNull()
})
it('刷新后的在途观察窗口跟随新回报，结束后严格使用终态时间', () => {
  const active = executionRows([{ ...baseOrder, orderStatus: 'PARTIALLY_FILLED', filledQty: '40' }], 100, null)
  expect(orderWindow(active, active[0], 40)?.end).toBe(50)
  expect(orderWindow(active, active[0], 65)?.end).toBe(65)
  const closed = executionRows([baseOrder], 100, null)
  expect(orderWindow(closed, closed[0], 65)?.end).toBe(50)
  expect(orderWindow(closed, closed[0], 65)?.follow).toBeUndefined()
  const current = orderWindow(active, active[0], 65)!
  const late = [
    { ...print, id: 'before', time: 50, price: 99 },
    { ...print, id: 'next', time: 58, price: 99 },
    { ...print, id: 'beyond', time: 62, price: 101 },
  ]
  expect(
    tradesSinceReport(intervalSnapshot({ ...current, side: 'buy', limit: '100' }, late, coverage), active[0]),
  ).toEqual({ total: 2, eligible: 1 })
  expect(tradesSinceReport(intervalSnapshot(current, late, null), active[0])).toBeNull()
})

it('逐日双边价差按盘口数量和显示时区取最近秩，限价、资金及缺档分别计数', () => {
  const start = Date.parse('2026-12-31T15:59:59Z')
  const record = (i: number, ask: number, limit = '105') => {
    const time = start + i * 100
    const orders = executionRows(
      [{ ...baseOrder, price: limit, clientOrderId: 'C' + i, submittedAt: time, ackAt: time + 1, tsLast: time + 9 }],
      time + 20,
      null,
    )
    const sample = executionList(orders, orders, [{ ...fill, order: orders[0].key, time: time + 3 }])[0].sample!
    const book = {
      instrument: w.instrument,
      time,
      mid: '100',
      bids: [{ price: 200 - ask, amount: 100 }],
      asks: [
        { price: ask, amount: 50 },
        { price: ask + 1, amount: 50 },
      ],
      quote: { bid: 200 - ask, ask, bidSize: 100, askSize: 50 },
    }
    return { sample, book }
  }
  const a = record(0, 101),
    b = record(1, 102),
    c = record(2, 101, '100'),
    d = record(10, 101)
  const records = [a, b, c, { ...record(3, 101), book: null }, d]
  const data = (cash = '', holding = '') =>
    quotedDistribution(records, w.instrument, 'buy', 'CNY', 'Asia/Shanghai', '100', cash, holding)
  const values = data()!
  expect(values).toHaveLength(6)
  expect(values[0]).toMatchObject({ day: '2027-01-01', qty: '50', covered: 1, total: 1 })
  expect(values[4]).toMatchObject({
    day: '2026-12-31',
    qty: '100',
    covered: 2,
    total: 4,
    skipped: { limit: 1, missing: 1, depth: 0, funds: 0 },
  })
  expect(values[4].p50?.bp.toFixed()).toBe('250')
  expect(values[4].p95?.bp.toFixed()).toBe('450')
  expect(values[4].p95?.order.clientOrderId).toBe('C1')
  expect(values[5].skipped.depth).toBe(2)
  expect(data('10150')![4].skipped.funds).toBe(1)
  expect(data('', '99')![4].covered).toBe(0)
  expect(data('-1')).toBeNull()
  expect(
    quotedDistribution([{ sample: a.sample, book: d.book }], w.instrument, 'buy', 'CNY', 'utc', '100', '', '')![0]
      .skipped.missing,
  ).toBe(1)
  expect(quotedDistribution(records, w.instrument, 'sell', 'CNY', 'utc', '100', '', '')).toEqual([])
})
it('按已成量取下单时的真实对手档，最后一档只用所需量，买卖方向都以多付、少收为正', () => {
  const asks = [
    { price: 99, amount: 60 },
    { price: 100, amount: 80 },
  ]
  const bids = [
    { price: 98, amount: 70 },
    { price: 97, amount: 50 },
  ]
  const book = {
    instrument: w.instrument,
    time: w.start,
    mid: '98.5',
    bids,
    asks,
    quote: { bid: 98, ask: 99, bidSize: 70, askSize: 60 },
  }
  const rows = executionRows([baseOrder], 100, null)
  const f = { ...fill, order: rows[0].key }
  const compare = (trade = f) => compareDepth(book, w, rows, rows[0], [trade])
  // 实付 10000。静态买入 60×99 + 40×100 = 9940，实付多 60。5 元实收费用不计进价差。
  expect(compare()).toMatchObject({
    price: '99.4',
    average: '100',
    count: 2,
    covered: '100',
    difference: '60',
    currency: 'CNY',
  })
  expect(compare({ ...f, fees: null })).toMatchObject({ difference: '60' })
  expect(compare({ ...f, price: '99' })).toMatchObject({ difference: '-40' })
  const sell = executionRows([{ ...baseOrder, orderSide: 'SELL', price: '97' }], 100, null)
  expect(
    compareDepth(book, orderWindow(sell, sell[0])!, sell, sell[0], [{ ...f, side: 'sell', price: '97' }]),
  ).toMatchObject({ price: '97.7', difference: '70' })
  const partial = executionRows([{ ...baseOrder, orderStatus: 'PARTIALLY_FILLED', filledQty: '50' }], 100, null)
  expect(compareDepth(book, w, partial, partial[0], [{ ...f, qty: '50' }])).toMatchObject({
    price: '99',
    quantity: '50',
    count: 1,
    difference: '50',
  })
  expect(compare({ ...f, time: w.start }).issue).toBe('time')
  expect(compare({ ...f, order: 'another' }).issue).toBe('identity')
  expect(compareDepth(book, w, rows, rows[0], [f], true).issue).toBe('spec')
  const contracts = { ...f, spec: { kind: 'linear' as const, contractSize: '0.01', quote: 'USDT' } }
  expect(compareDepth(book, w, rows, rows[0], [contracts])).toMatchObject({
    quantity: '1',
    price: '99',
    difference: '1',
    currency: 'USDT',
  })
  const small = { ...book, asks: asks.slice(0, 1) }
  expect(compareDepth(small, w, rows, rows[0], [f])).toMatchObject({
    price: null,
    covered: '60',
    limited: false,
    difference: null,
  })
  const changed = executionRows(
    [{ ...baseOrder, amended: true, amendments: [{ time: 20, note: 'price 99 → 100' }] }],
    100,
    null,
  )
  expect(compareDepth(book, orderWindow(changed, changed[0])!, changed, changed[0], [f])).toMatchObject({
    price: null,
    covered: '60',
    limited: true,
    difference: null,
  })
})

it('仅对可核实的同一委托按数量加权，费用同币相加，缺价或混用基准不报整单成本', () => {
  const rows = executionRows([baseOrder], 100, null)
  const a = { ...fill, qty: '25', order: rows[0].key }
  const b = { ...a, key: 'b', tradeId: 'b', qty: '75', price: '98', bench: { ...fill.bench!, price: '98' } }
  expect(orderMismatch(w, rows, rows[0], [a, b])).toBeNull()
  expect(orderMismatch(w, rows, rows[0], [a, { ...b, tradeId: a.tradeId }])).toBe('identity')
  expect(orderMismatch(w, rows, rows[0], [a, { ...b, spec: { ...b.spec!, quote: 'USD' } }])).toBe('spec')
  expect(orderCost([a, b])).toMatchObject({
    average: '98.5',
    benchmark: '97.5',
    currency: 'CNY',
    stats: { slippage: '100', fee: '10', cost: '110' },
  })
  expect(orderCost([a, { ...b, bench: null }])).toBeNull()
  expect(orderCost([a, { ...b, bench: { ...b.bench, basis: 'last' } }])).toBeNull()
  expect(costBreakdown([fill], [{ ...print, before: { ...quote(97), bidSize: 0 } }]).entries[0].parts).toMatchObject({
    missing: 'book',
    wait: null,
    impact: null,
  })
})

it('全市场量与母单限价内量分列，成交按标的数而非笔数或名义金额，等价成交不漏', () => {
  const rows = executionRows([baseOrder], 100, null)
  const own = { ...fill, order: rows[0].key }
  const observed = intervalSnapshot(w, [...market, print], coverage)
  expect(observed.volume).toEqual({ total: '400', eligible: '200' })
  expect(volumeParticipation(observed, [own], rows, rows[0])).toEqual({
    own: '100',
    totalPct: '25',
    eligiblePct: '50',
    issue: null,
  })
  const sell = executionRows([{ ...baseOrder, orderSide: 'SELL' }], 100, null)
  const sellWindow = orderWindow(sell, sell[0])!
  const sold = intervalSnapshot(sellWindow, market, coverage)
  expect(sold.volume).toEqual({ total: '400', eligible: '300' })
  expect(volumeParticipation(sold, [{ ...own, side: 'sell' }], sell, sell[0])).toMatchObject({
    totalPct: '25',
    eligiblePct: '33.333333333333333333',
  })
})

it('正向合约只折一次，原始数量、反向合约和不一致的规格不计算参与率', () => {
  const instrument = 'BTCUSDT-PERP.OKX'
  const rows = executionRows([{ ...baseOrder, instrumentId: instrument }], 100, null)
  const own: CostFill = {
    ...fill,
    order: rows[0].key,
    instrument,
    spec: { kind: 'linear', contractSize: '0.01', quote: 'USDT' },
  }
  const snapshot = intervalSnapshot({ ...w, instrument }, market, coverage)
  expect(volumeParticipation(snapshot, [own], rows, rows[0])).toMatchObject({
    own: '1',
    totalPct: '0.25',
    eligiblePct: '0.5',
  })
  expect(volumeParticipation(snapshot, [own], rows, rows[0], true).issue).toBe('spec')
  expect(
    volumeParticipation(snapshot, [{ ...own, spec: { ...own.spec!, kind: 'inverse' } }], rows, rows[0]).issue,
  ).toBe('spec')
  const partial = { ...own, qty: '50' }
  expect(
    volumeParticipation(
      snapshot,
      [
        partial,
        {
          ...partial,
          tradeId: 'other',
          key: 'other',
          spec: { ...own.spec!, contractSize: '1' },
        },
      ],
      rows,
      rows[0],
    ).issue,
  ).toBe('spec')
})

it('只累加已核对的末级单，子单单独以母单执行期为基准，子单之间不能抵消缺报', () => {
  const rows = executionRows(
    [
      baseOrder,
      ...['40', '60'].map((qty, i) => ({
        ...baseOrder,
        clientOrderId: 'c' + i,
        parentClientId: 'p',
        quantity: qty,
        filledQty: qty,
      })),
    ],
    100,
    null,
  )
  const children = rows.slice(1).map((row) => ({
    ...fill,
    order: row.key,
    qty: row.filled!,
    key: row.key,
    tradeId: row.order.clientOrderId,
  }))
  const entries = executionList(rows, rows, children)
  expect(entries.map(({ row, depth }) => [row.order.clientOrderId, depth])).toEqual([
    ['p', 0],
    ['c0', 1],
    ['c1', 1],
  ])
  expect(entries.map((x) => x.cost?.stats.slippage)).toEqual(['400', '160', '240'])
  // 只筛一行仍沿原始亲缘核算，不把另一个子单的成交并到该子单。
  expect(executionList(rows, [rows[0]], children)[0].cost?.stats.count).toBe(2)
  expect(executionList(rows, [rows[1]], children)[0].cost?.stats.count).toBe(1)
  expect(executionList(rows, rows, children.slice(1))[0].cost).toBeNull()
  const samples = entries.flatMap(({ sample }) => (sample ? [sample] : []))
  const value = intervalSnapshot(w, tape, coverage)
  const aggregate = compareBenchmarks(
    samples.map((sample) => ({ sample, value })),
    'vwap',
  )
  expect(aggregate.groups).toHaveLength(1)
  expect(aggregate.groups[0].items).toHaveLength(1)
  expect(aggregate.groups[0].stats).toMatchObject({ count: 2, notional: '9950', slippage: '50', fee: '10', cost: '60' })
  const cohort = costHistory(samples.map((sample) => ({ sample, value })))
  expect(cohort).toHaveLength(1)
  expect(cohort[0]).toHaveLength(1)
  expect(cohort[0][0]).toMatchObject({ amount: 9950, liquidity: 19900, fee: 10, currency: 'CNY' })
  expect(
    costHistory(samples.map((sample) => ({ sample, value: { ...value, volume: { total: '200', eligible: '90' } } }))),
  ).toEqual([])
  expect(
    costHistory(samples.map((sample) => ({ sample: { ...sample, row: { ...sample.row, remaining: '1' } }, value }))),
  ).toEqual([])
  expect(executionList(rows, [rows[1]], children)[0].sample?.issue).toBe('incomplete')
  expect(executionList(rows, rows, children.slice(1))[0].sample?.issue).toBe('quantity')
  const snapshot = intervalSnapshot(orderWindow(rows, rows[1])!, market, coverage)
  expect(volumeParticipation(snapshot, children, rows, rows[0]).totalPct).toBe('25')
  expect(volumeParticipation(snapshot, [children[0]], rows, rows[1]).totalPct).toBe('10')
  expect(
    volumeParticipation(
      snapshot,
      children.map((child) => ({ ...child, qty: '50' })),
      rows,
      rows[0],
    ).issue,
  ).toBe('quantity')
  expect(volumeParticipation(snapshot, [{ ...fill, order: rows[0].key }], rows, rows[0]).issue).toBe('identity')
  const stricter = executionRows(
    rows.map(({ order }, i) => (i === 1 ? { ...order, price: '99' } : order)),
    100,
    null,
  )
  expect(volumeParticipation(snapshot, children, stricter, stricter[0]).issue).toBe('limit')
  const repriced = executionRows(
    rows.map(({ order }, i) =>
      i === 1
        ? {
            ...order,
            amended: true,
            amendments: [{ time: 30, note: 'price 99 → 100' }],
          }
        : order,
    ),
    100,
    null,
  )
  expect(volumeParticipation(snapshot, [children[0]], repriced, repriced[1]).issue).toBe('ambiguous')
})

it('价格为 99、100、103 的等量买单，限价 100 时按合格逐笔核算，单列全量口径产生的反向偏差', () => {
  const rows = executionRows([baseOrder], 100, null)
  const deals = [{ ...fill, order: rows[0].key }]
  const phases = executionPhases(intervalSnapshot(w, tape, coverage), rows, rows[0], deals)
  expect(phases[0]).toMatchObject({
    qty: '100',
    own: '100',
    participation: '50',
    market: { volume: { total: '300', eligible: '200' } },
    vwap: { benchmark: '99.5', stats: { slippage: '50', cost: '55' } },
  })
  expect(Number(phases[0].raw?.stats.slippage)).toBeCloseTo(-66.66667)
  expect(Number(phases[0].difference)).toBeCloseTo(116.66667)
  expect(executionPhases(intervalSnapshot(w, tape, null), rows, rows[0], deals)).toEqual([])
  expect(executionPhases(intervalSnapshot(w, tape, coverage), rows, rows[0], deals, true)[0].participation).toBeNull()
})
it('每次有效改价独立分段，成交与费用不跨段，不把改价同毫秒的数据拆成两个可信区间', () => {
  const rows = executionRows(
    [{ ...baseOrder, price: '104', amended: true, amendments: [{ time: 40, note: 'price 100 → 104' }] }],
    100,
    null,
  )
  const changed = orderWindow(rows, rows[0])!
  const deals = [
    { ...fill, order: rows[0].key, qty: '40' },
    { ...fill, order: rows[0].key, key: 'next', price: '103', qty: '60', tradeId: 'outside', time: 50, fees: null },
  ]
  const result = executionPhases(intervalSnapshot(changed, tape, coverage), rows, rows[0], deals)
  expect(result).toHaveLength(2)
  expect(result[0]).toMatchObject({
    own: '40',
    participation: '20',
    vwap: { stats: { slippage: '20', fee: '5', feesComplete: true } },
  })
  expect(result[1]).toMatchObject({
    own: '60',
    participation: '60',
    vwap: { stats: { slippage: '0', feesComplete: false } },
    twap: null,
  })
  expect(
    executionPhases(
      intervalSnapshot(changed, [...tape, { ...print, id: 'bound', time: 40 }], coverage),
      rows,
      rows[0],
      deals,
    ),
  ).toEqual([])
  expect(
    executionPhases(intervalSnapshot(changed, tape, coverage), rows, rows[0], [deals[0], { ...deals[1], time: 40 }]),
  ).toEqual([])
})
it('按生效限价逐段筛量，改价同毫秒、冲突逐笔、缺口与超量均不报比例', () => {
  const rows = executionRows(
    [{ ...baseOrder, price: '104', amended: true, amendments: [{ time: 40, note: 'price 100 → 104' }] }],
    100,
    null,
  )
  const changed = orderWindow(rows, rows[0])!
  const own = { ...fill, order: rows[0].key }
  const result = (t: Trade[], f = own, proof: TradeCoverage | null = coverage) =>
    volumeParticipation(intervalSnapshot(changed, t, proof), [f], rows, rows[0])
  expect(result(market).eligiblePct).toBe('25')
  expect(result(market, { ...own, time: 40 }).issue).toBe('ambiguous')
  expect(result(market, { ...own, price: '101' }).issue).toBe('limit')
  expect(result(market, { ...own, price: '101', time: 41 }).eligiblePct).toBe('25')
  expect(result([...market, { ...print, time: 40, id: 'tied' }]).issue).toBe('ambiguous')
  expect(result([...market, { ...print, amount: 10 }]).issue).toBe('coverage')
  expect(result(market, own, null).totalPct).toBeNull()
  expect(result(market, own, { ...coverage, gaps: [{ from: 21, to: 22, lost: true }] }).issue).toBe('coverage')
  expect(result([{ ...print, amount: 99 }])).toMatchObject({ issue: 'exceeds', totalPct: null, eligiblePct: null })
})

const at = Date.parse('2026-09-02T10:15:00+08:00')
const trade = { ...fill, time: at }
const future = { ...print, id: 'later', time: at + 500, price: 101, after: quote(101) }
function laterTape(
  prints: Trade[] = [future],
  side: WindowSpec['side'] = 'buy',
  proof: TradeCoverage | null = { ...coverage, from: at },
) {
  return intervalSnapshot({ ...w, start: at, end: at + 1000, side }, prints, proof)
}

it('含费实现价差遵循成交方向，用观察时刻中价拆分，异币、缺失手续费和缺盘口分别处理', () => {
  const quotes = [{ ...print, time: at }]
  const calc = (f: CostFill, markets = quotes) => {
    const [{ parts }] = costBreakdown([f], markets).entries
    return realizedSpread(f, parts, fillMarkout(f, laterTape([future], f.side), 500))
  }
  expect(calc(trade)).toEqual({ currency: 'CNY', realized: '-200', drift: '400', net: '-195' })
  expect(calc({ ...trade, side: 'sell' })).toMatchObject({ realized: '200', drift: '-400', net: '205' })
  expect(calc({ ...trade, fees: null })?.net).toBeNull()
  expect(calc({ ...trade, fees: [{ kind: 'commission', amount: '2', currency: 'USD' }] })?.net).toBeNull()
  expect(calc({ ...trade, fees: [{ kind: 'commission', amount: '-2', currency: 'CNY' }] })?.net).toBe('-202')
  expect(calc(trade, [])).toBeNull()
  expect(calc(trade, [{ ...quotes[0], before: undefined }])).toBeNull()
})
it('整单实现价差按名义金额加权。缺一笔费用只报毛额，缺一笔时点不把部分成交当成整单', () => {
  const [{ parts }] = costBreakdown([trade], [{ ...print, time: at }]).entries
  const first = { fill: trade, parts, point: fillMarkout(trade, laterTape(), 500) }
  const secondTrade = { ...trade, key: 'two', qty: '200', fees: [] }
  const second = {
    fill: secondTrade,
    parts: costBreakdown([secondTrade], [{ ...print, time: at }]).entries[0].parts,
    point: fillMarkout(secondTrade, laterTape(), 500),
  }
  const totals = spreadTotals([first, second])
  expect(totals).toMatchObject({ realized: '-600', drift: '1200', net: '-595', covered: 2, feeCovered: 2 })
  expect(Number(totals.netBp)).toBeCloseTo((-595 / 30000) * 10000)
  expect(spreadTotals([first, { ...second, fill: { ...second.fill, fees: null } }])).toMatchObject({
    realized: '-600',
    net: null,
    netBp: null,
  })
  expect(spreadTotals([first, { ...second, point: null }])).toMatchObject({ covered: 1, net: null, realized: null })
})
it('尾笔成交后继续查同源逐笔，早先已覆盖的观察不补查，不能拉到未来', () => {
  const tape = laterTape()
  const last = { ...trade, time: at + 1000 }
  expect(markoutWindow(tape, [trade], null, at + 2000)).toBeNull()
  expect(markoutWindow(tape, [last], 500, at + 1499)).toBeNull()
  expect(markoutWindow(tape, [trade, last], null, at + 2000)).toMatchObject({
    start: at + 1000,
    end: at + 2000,
    limit: null,
  })
  expect(markoutWindow(tape, [trade, last], 500, at + 2000)).toMatchObject({ start: at + 1000, end: at + 1500 })
  expect(markoutWindow(tape, [last], null, at + 90_000)?.end).toBe(at + 61_000)
  expect(markoutWindow(laterTape([], 'buy', null), [last], null, at + 2000)).toBeNull()
})

it('逐笔成交价与盘口中价单列，成交后报价不按原限价过滤，买卖方向相反', () => {
  expect(fillMarkout(trade, laterTape(), 500)).toMatchObject({
    issue: null,
    elapsed: 500,
    at: at + 500,
    tradePrice: '101',
    tradeBp: '100',
    mid: '102',
    bp: '200',
  })
  expect(fillMarkout({ ...trade, side: 'sell' }, laterTape([future], 'sell'), null)).toMatchObject({
    issue: null,
    elapsed: 500,
    tradeBp: '-100',
    bp: '-200',
  })
  const actual = laterTape([{ ...future, after: undefined }])
  expect(fillMarkout(trade, actual, 500)).toMatchObject({ tradeBp: '100', bp: null, mid: null })
  expect(fillMarkout(trade, actual, 499).issue).toBe('book')
  expect(fillMarkout(trade, actual, 501).issue).toBe('book')
  expect(fillMarkout(trade, actual, 500, at + 499).issue).toBe('pending')
  expect(fillMarkout(trade, actual, 1001).issue).toBe('short')
  expect(fillMarkout(trade, laterTape([future], 'buy', null), 500).issue).toBe('coverage')
  expect(fillMarkout(trade, laterTape([future, { ...future, id: 'same' }]), null).issue).toBe('ambiguous')
  expect(fillMarkout({ ...trade, instrument: '000001.XSHE' }, actual, 500).issue).toBe('fill')
})

it('午休、跨交易日、同一毫秒自身成交和没有后续窗口分开处理', () => {
  expect(fillMarkout(trade, laterTape([{ ...future, time: at }]), null).issue).toBe('short')
  expect(fillMarkout(trade, laterTape(), 3 * 3600000).issue).toBe('closed')
  expect(fillMarkout(trade, laterTape(), 24 * 3600000).issue).toBe('day')
})

it('最优一档必须与目标品种和时刻匹配，空档、错时和穿价不作为中价', async () => {
  const target = at + 500
  const depth = { time: target, bids: [{ price: 97, amount: 1 }], asks: [{ price: 99, amount: 1 }] }
  const feed: Datafeed = {
    getDepthHistory: async ({ symbol, start, end, depth: levels }) => {
      expect([symbol, start, end, levels]).toEqual([w.instrument, target, target, 1])
      return [depth]
    },
    getBars: async () => [],
    subscribeBars: () => () => {},
  }
  const signal = new AbortController().signal
  const book = await readMarkoutBook(feed, w.instrument, target, signal)
  expect(fillMarkout(trade, laterTape([]), 500, target, book)).toMatchObject({
    issue: null,
    depth: true,
    bp: '-200',
    mid: '98',
    tradePrice: null,
    tradeBp: null,
  })
  expect(fillMarkout(trade, laterTape([]), 500, target, { ...book!, instrument: '000001.XSHE' }).issue).toBe('book')
  for (const patch of [{ time: target - 1 }, { asks: [] }, { asks: [{ price: 96, amount: 1 }] }]) {
    expect(
      await readMarkoutBook(
        { ...feed, getDepthHistory: async () => [{ ...depth, ...patch }] },
        w.instrument,
        target,
        signal,
      ),
    ).toBeNull()
  }
})

it('同一行情源回放下单时的盘口，核实价差、时间与冲击，不覆盖原始基准', async () => {
  const depth = {
    time: 10,
    bids: [
      { price: 95, amount: 20 },
      { price: 94, amount: 30 },
    ],
    asks: [{ price: 97, amount: 15 }],
  }
  const feed: Datafeed = {
    getDepthHistory: async () => [depth],
    getBars: async () => [],
    subscribeBars: () => () => {},
  }
  const signal = new AbortController().signal
  const book = await readExecutionBook(feed, w.instrument, 10, signal)
  expect(book?.mid).toBe('96')
  const priced = priceFromBook([{ ...fill, bench: null }], book)
  expect(orderCost(priced)).toMatchObject({ basis: 'order_book', stats: { fee: '5', cost: '405' } })
  expect(costBreakdown(priced, [print]).totals).toEqual({ wait: '200', impact: '100', spread: '100' })
  expect(priceFromBook([fill], book)[0].bench?.basis).toBe('mid')
  for (const extra of [{ time: 10 }, { instrument: '000001.XSHE' }, { time: null }]) {
    expect(priceFromBook([{ ...fill, ...extra, bench: null }], book)[0].bench).toBeNull()
  }
  for (const bad of [
    { ...depth, bids: [...depth.bids].reverse() },
    { ...depth, asks: [{ price: 96, amount: 0 }] },
  ])
    expect(
      await readExecutionBook({ ...feed, getDepthHistory: async () => [bad] }, w.instrument, 10, signal),
    ).toBeNull()
})

it('策略区间基准先按各自执行期取价，以基准金额加权，买卖方向、计价币和缺档分别处理', () => {
  const build = (id: string, side: 'buy' | 'sell', quote: string, qty: string) => {
    const rows = executionRows(
      [{ ...baseOrder, clientOrderId: id, orderSide: side.toUpperCase(), quantity: qty, filledQty: qty }],
      100,
      null,
    )
    const order = rows[0].key
    const sample = executionList(rows, rows, [
      { ...fill, key: id, order, qty, side, spec: { ...fill.spec!, quote } },
    ])[0].sample!
    expect(sample.issue).toBeNull()
    return sample
  }
  const buy = build('A', 'buy', 'CNY', '100')
  const sell = build('B', 'sell', 'CNY', '300')
  const foreign = build('C', 'buy', 'USD', '10')
  const value = intervalSnapshot(w, tape, coverage)
  const other = intervalSnapshot({ ...w, side: 'sell' }, tape, coverage)
  const entries = [
    { sample: buy, value },
    { sample: sell, value: other },
    { sample: foreign, value },
    { sample: build('D', 'buy', 'CNY', '10'), value: { bench: null, missing: 'coverage' as const } },
  ]
  const { groups, missing } = compareBenchmarks(entries, 'vwap')
  // (100-99.5)×100 + (101.5-100)×300，分母是两个不同的基准金额。
  expect(groups.map((x) => x.currency)).toEqual(['CNY', 'USD'])
  const split = compareBenchmarks(
    [
      { sample: buy, value: { ...value, constraint: observeLimit(value, null) } },
      { sample: sell, value: { ...other, constraint: observeLimit(other, null) } },
      entries[2],
      entries[3],
    ],
    'vwap',
    'tradePrice',
    true,
  )
  expect(split.groups.map((g) => [g.currency, g.constraint, g.stats.slippage])).toEqual([
    ['CNY', 'sampled', '50'],
    ['CNY', 'blocked', '450'],
    ['USD', 'unknown', '5'],
  ])
  expect(split.missing).toEqual(missing)
  expect(groups[0].stats.slippage).toBe('500')
  const trade = { tradePrice: '101', mid: null }
  const covered = [
    { sample: buy, value: { ...value, after: new Map([[30, { ...trade, mid: '99' }]]) } },
    { sample: sell, value: { ...other, after: new Map([[30, trade]]) } },
  ]
  // 买入 100 股有利一元，卖出 300 股不利一元。盘口缺一笔，不借逐笔价补足。
  const result = compareBenchmarks(covered, 'vwap')
  expect(result.groups[0].after).toEqual({ covered: 2, count: 2, bp: '-50' })
  expect(result.groups[0].items.map((x) => x.after.bp)).toEqual(['-100', '100'])
  expect(compareBenchmarks(covered, 'vwap', 'mid').groups[0].after).toEqual({ covered: 1, count: 2, bp: '-100' })
  // 同一批原始损耗为 (100−96)×100+(96−100)×300+10；缺档的 D 不得只加入原始侧。
  expect(groups[0].matched).toEqual({
    excluded: 0,
    pairs: [{ basis: 'mid', count: 2, original: '-790', interval: '510', delta: '1300' }],
  })
  expect(groups[1].matched).toEqual({ excluded: 1, pairs: [] })
  const changed = (patch: Partial<CostFill>) => ({
    sample: { ...sell, fills: [{ ...sell.fills[0], ...patch }] },
    value: other,
  })
  const compare = (patch: Partial<CostFill>) =>
    compareBenchmarks([entries[0], changed(patch)], 'vwap').groups[0].matched
  for (const patch of [{ fees: null }, { bench: null }]) {
    expect(compare(patch)).toEqual({
      excluded: 1,
      pairs: [{ basis: 'mid', count: 1, original: '405', interval: '55', delta: '-350' }],
    })
  }
  expect(compare({ bench: { ...sell.fills[0].bench!, basis: 'before_fill' } })?.pairs.map((p) => p.basis)).toEqual([
    'mid',
    'before_fill',
  ])
  expect(groups[0].after).toEqual({ count: 2, covered: 0, bp: null })
  expect(groups[0].stats).toMatchObject({ slippage: '500', notional: '40400', bps: '123.7624', cost: '510' })
  expect(groups[1].stats).toMatchObject({ slippage: '5', fee: '0', otherFees: fill.fees })
  expect(missing.map((x) => x.issue)).toEqual(['coverage'])
  expect(
    compareBenchmarks([{ sample: buy, value: { bench: { ...value.bench!, twap: null } } }], 'twap').missing[0].issue,
  ).toBe('noDuration')
  expect(compareBenchmarks([{ sample: buy }], 'recorded').groups[0].stats.slippage).toBe('400')
})
