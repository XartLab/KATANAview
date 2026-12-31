// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import {
  type PositionRow,
  type Account,
  type InstrumentSpec,
  type Order,
  type BookInput,
  D,
  dec,
} from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import type { TargetItem, TargetPortfolio } from '../kit/order/targets'
import { buildBook } from '../ledger-tables/position-book'
import { buildRebalance, specFromDirectory, splitQty, tradeRules, type TradeRules } from '../ledger-tables/rebalance'

// 再平衡台的算法（RebalanceDesk 卡、product.md §3）：每条规则一个用例，期望值是手算的。

const S1 = '600519.XSHG'
const S2 = '000858.XSHE'
const S3 = '300750.XSHE'
const PERP = 'BTCUSDT-PERP.BINANCE'

const account = (id: string, name: string): Account => ({
  id,
  name,
  source: 'manual',
  currency: 'CNY',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 0,
  rev: 0,
  deletedAt: null,
})
const spec = (ref: string, kind: InstrumentSpec['kind'], quote: string, qtyStep: string): InstrumentSpec => ({
  ref,
  kind,
  base: 'X',
  quote,
  tickSize: '0.01',
  contractSize: '1',
  qtyStep,
  allowShort: true,
  rev: 0,
  deletedAt: null,
})
const position = (accountId: string, instrument: string, qty: string): PositionRow => ({
  accountId,
  instrument,
  leg: 'net',
  qty,
  avgPrice: '1',
  lots: [{ id: `${accountId}${instrument}`, direction: Number(qty) > 0 ? 'long' : 'short', qty, price: '1', time: 1 }],
  realizedPnl: [],
  fees: [],
})
const order = (accountId: string, instrument: string, side: 'buy' | 'sell', qty: string) =>
  ({
    id: `o-${accountId}-${instrument}-${side}-${qty}`,
    accountId,
    instrument,
    side,
    type: 'limit',
    qty,
    price: '1',
    stopPrice: null,
    state: 'working',
    filledQty: '0',
    comment: '',
  }) as Order

const SPECS = new Map([
  [S1, spec(S1, 'stock', 'CNY', '100')],
  [S2, spec(S2, 'stock', 'CNY', '100')],
  [S3, spec(S3, 'stock', 'CNY', '0')],
  [PERP, spec(PERP, 'linear', 'CNY', '0')],
])
const book = (extra: Partial<BookInput> = {}): BookInput => ({
  positions: [],
  liveOrders: [],
  accounts: [account('a1', '主账户'), account('a2', '副账户')],
  specs: SPECS,
  prices: new Map([
    [S1, '100'],
    [S2, '50'],
    [S3, '20'],
    [PERP, '10'],
  ]),
  classOf: () => null,
  ...extra,
})
const portfolio = (mode: 'weights' | 'qty', items: [string, string][], accountIds = ['a1', 'a2']): TargetPortfolio => ({
  id: 't',
  name: '测试',
  source: { kind: 'manual' },
  mode,
  currency: 'CNY',
  accountIds,
  items: items.map(([instrument, value]): TargetItem => ({ instrument, value, locked: false })),
  updatedAt: 0,
})
const run = (input: BookInput, target: TargetPortfolio, rules: Partial<TradeRules> = {}, threshold = 1.5) =>
  buildRebalance({
    book: input,
    target,
    rules: { ...tradeRules(input.specs, () => undefined, 0), ...rules },
    threshold,
  })
const rowOf = (result: ReturnType<typeof run>, instrument: string) =>
  result.rows.find((row) => row.instrument === instrument)!

describe('五个数：New Delta = Target − Projected，在途不重复生成交易', () => {
  it('product.md §3 的例子：实际 6000 + 在途 2000，目标 10000：还需买 2000，不是 4000', () => {
    const input = book({
      positions: [position('a1', S1, '6000')],
      liveOrders: [order('a1', S1, 'buy', '2000')],
    })
    const result = run(input, portfolio('qty', [[S1, '10000']], ['a1']))
    const row = rowOf(result, S1)
    expect([row.actual, row.inflight, row.projected, row.target, row.delta]).toEqual([
      '6000',
      '2000',
      '8000',
      '10000',
      '2000',
    ])
    expect(row.trade).toMatchObject({ side: 'buy', qty: '2000', price: '100' })
  })

  it('在途卖单：实际 1000，在途卖 300，目标 400：只再卖 300（Projected 700）', () => {
    const input = book({
      positions: [position('a1', S1, '1000')],
      liveOrders: [order('a1', S1, 'sell', '300')],
    })
    const row = rowOf(run(input, portfolio('qty', [[S1, '400']], ['a1'])), S1)
    expect([row.projected, row.delta]).toEqual(['700', '-300'])
    expect(row.trade).toMatchObject({ side: 'sell', qty: '300' })
  })

  it('在途单已经补上缺口：不出交易，漂移按 Projected 算所以也不超阈值', () => {
    const input = book({
      positions: [position('a1', S1, '600'), position('a1', S2, '1000')],
      liveOrders: [order('a1', S1, 'buy', '200')],
    })
    // 基数 60000 + 50000 = 110000；S1 目标 800 股 = 80000/110000 = 72.727…%
    const result = run(input, portfolio('qty', [[S1, '800']], ['a1']))
    const row = rowOf(result, S1)
    expect(row.delta).toBe('0')
    expect(row.trade).toBeNull()
    expect(row.drift).toBeCloseTo(0, 12)
    expect(row.within).toBe(true)
  })

  it('只有在途、还没有仓位的品种也有一行：实际 0，Projected 是在途', () => {
    const input = book({
      positions: [position('a1', S2, '1000')],
      liveOrders: [order('a1', S1, 'buy', '300')],
    })
    const row = rowOf(run(input, portfolio('qty', [[S1, '500']], ['a1'])), S1)
    expect([row.actual, row.inflight, row.projected, row.delta]).toEqual(['0', '300', '300', '200'])
    expect(row.trade).toMatchObject({ side: 'buy', qty: '200' })
  })

  it('权重模式：目标权重 × 基数 ÷ 现价；整手向零取整，剩余漂移算进「再平衡后」', () => {
    // 基数 60000 + 50000 = 110000
    const input = book({ positions: [position('a1', S1, '600'), position('a1', S2, '1000')] })
    const result = run(
      input,
      portfolio(
        'weights',
        [
          [S1, '40'],
          [S2, '60'],
        ],
        ['a1'],
      ),
    )
    const s1 = rowOf(result, S1)
    const s2 = rowOf(result, S2)
    // S1 目标 440 股，实际 600：卖 160 → 取整到 100；S2 目标 1320，实际 1000：买 320 → 300
    expect([s1.target, s1.delta]).toEqual(['440', '-160'])
    expect(s1.trade).toMatchObject({ side: 'sell', qty: '100', rounded: true, lot: '100' })
    expect([s2.target, s2.delta]).toEqual(['1320', '320'])
    expect(s2.trade).toMatchObject({ side: 'buy', qty: '300', rounded: true })
    expect(s1.drift).toBeCloseTo(60000 / 110000 - 0.4, 12)
    // 交易之后 S1 500 股 = 50000/110000，S2 1300 股 = 65000/110000
    expect(s1.afterDrift).toBeCloseTo(50000 / 110000 - 0.4, 12)
    expect(s2.afterDrift).toBeCloseTo(65000 / 110000 - 0.6, 12)
    expect(result.summary.maxDriftAfter).toBeCloseTo(50000 / 110000 - 0.4, 12)
    expect(result.summary.trades).toBe(2)
    expect(result.summary.turnover).toBeCloseTo((100 * 100 + 300 * 50) / 110000, 12)
    expect(result.summary.cashTarget).toBeCloseTo(0, 12)
  })

  it('合计目标不到 100% 时，剩下的是目标现金', () => {
    const input = book({ positions: [position('a1', S1, '600')] })
    expect(run(input, portfolio('weights', [[S1, '70']], ['a1'])).summary.cashTarget).toBeCloseTo(0.3, 12)
  })
})

describe('整手、可卖、涨跌停、费率', () => {
  it('不足一手不出交易', () => {
    const input = book({ positions: [position('a1', S1, '600'), position('a1', S2, '1000')] })
    // S1 目标 580 股：差 20 股，不到一手；用数量模式
    const row = rowOf(run(input, portfolio('qty', [[S1, '580']], ['a1']), {}, 0), S1)
    expect(row.delta).toBe('-20')
    expect(row.trade).toBeNull()
    expect(row.noTrade).toBe('lessThanLot')
  })

  it('没有步长的品种不取整（向零取到 8 位小数），清单上没有「整手」', () => {
    const input = book({ positions: [position('a1', S3, '10')] })
    const row = rowOf(run(input, portfolio('qty', [[S3, '12.3456789012']], ['a1']), {}, 0), S3)
    expect(row.trade).toMatchObject({ side: 'buy', qty: '2.3456789', rounded: false, lot: null })
  })

  it('品种有交易规则时整手取规则：台账规格没有步长的创业板股也按 100 股取整，科创板超出部分 1 股（#461）', () => {
    const stockOf = (ref: string, board: 'chinext' | 'star'): Instrument => ({
      ref,
      code: ref.slice(0, ref.lastIndexOf('.')),
      symbol: ref.slice(0, ref.lastIndexOf('.')),
      venue: ref.slice(ref.lastIndexOf('.') + 1),
      category: 'stocks',
      product: 'spot',
      base: ref.slice(0, ref.lastIndexOf('.')),
      quote: 'CNY',
      precision: 2,
      tickSize: 0.01,
      board,
    })
    const directory = new Map([
      [S3, stockOf(S3, 'chinext')],
      ['688981.XSHG', stockOf('688981.XSHG', 'star')],
    ])
    const rules = tradeRules(SPECS, (ref) => directory.get(ref), Date.parse('2026-10-21T10:00:00+08:00'))
    expect(rules.lot(S3)).toEqual({ min: '100', step: '100' })
    expect(rules.lot('688981.XSHG')).toEqual({ min: '200', step: '1' })
    // 品种目录里没有、交易所没有规则的照旧取台账规格
    expect(rules.lot(S1)).toEqual({ step: '100' })
    expect(rules.lot(PERP)).toBeNull()
    const input = book({ positions: [position('a1', S3, '10')] })
    const row = rowOf(run(input, portfolio('qty', [[S3, '312']], ['a1']), { lot: rules.lot }, 0), S3)
    expect(row.trade).toMatchObject({ side: 'buy', qty: '300', rounded: true, lot: '100', unallocated: '2' })

    const star = '688981.XSHG'
    const starBook = book({
      specs: new Map([[star, spec(star, 'stock', 'CNY', '1')]]),
      prices: new Map([[star, '10']]),
      positions: [position('a1', star, '150')],
    })
    const adjust = (qty: string) => rowOf(run(starBook, portfolio('qty', [[star, qty]], ['a1']), rules, 0), star)
    // 科创板买入差额只有 150 股时不出单，达到 200 股后可以逐股增加。持仓不足 200 股可以一次卖完。
    expect(adjust('300')).toMatchObject({ trade: null, noTrade: 'lessThanLot' })
    expect(adjust('300').unallocated).toBe('150')
    expect(adjust('351').trade).toMatchObject({ side: 'buy', qty: '201' })
    expect(adjust('0').trade).toMatchObject({ side: 'sell', qty: '150' })

    const both = { ...starBook, positions: [position('a1', star, '300'), position('a2', star, '300')] }
    const buy = rowOf(run(both, portfolio('qty', [[star, '900']]), rules, 0), star)
    expect(buy.trade?.allocations.map((part) => part.qty)).toEqual(['300'])
    const reserved = {
      ...starBook,
      specs: new Map([[S3, spec(S3, 'stock', 'CNY', '100')]]),
      prices: new Map([[S3, '10']]),
      positions: [position('a1', S3, '350')],
      liveOrders: [order('a1', S3, 'sell', '50')],
    }
    const sale = rowOf(run(reserved, portfolio('qty', [[S3, '150']]), rules, 0), S3).trade
    expect(sale).toMatchObject({ qty: '100', unallocated: '50' })
    const locked = { ...both, sellable: () => ({ available: '150', t1Locked: '150', reserved: '0' }) }
    for (const [ref, a, b, target, expected, rest] of [
      [S3, '110', '110', '120', ['100'], '0'],
      [S3, '110', '110', '0', ['110', '110'], '0'],
      [S3, '110', '110', '140', ['10', '10'], '60'],
      [star, '300', '200', '100', ['200', '200'], '0'],
      [star, '300', '300', '1001', ['201', '200'], '0'],
    ] as const) {
      const input = book({
        specs: new Map([[ref, spec(ref, 'stock', 'CNY', '1')]]),
        prices: new Map([[ref, '10']]),
        positions: [position('a1', ref, a), position('a2', ref, b)],
      })
      const trade = rowOf(run(input, portfolio('qty', [[ref, target]]), rules, 0), ref).trade
      expect.soft(trade?.allocations.map((part) => part.qty)).toEqual(expected)
      expect.soft(trade?.unallocated).toBe(rest)
    }
    expect(rowOf(run(locked, portfolio('qty', [[star, '0']]), rules, 0), star).trade).toBeNull()
    expect(rowOf(run(locked, portfolio('qty', [[star, '0']]), rules, 0), star).unallocated).toBe('600')
  })

  it('涨跌停价按昨收与板块幅度算：主板 10%、创业板 / 科创板 20%、北交所 30%、ST 在 2026-07-06 前 5%；没有昨收不算（#461）', () => {
    const stockOf = (ref: string, board: Instrument['board'], flags?: Instrument['flags']): Instrument => ({
      ref,
      code: ref.slice(0, ref.lastIndexOf('.')),
      symbol: ref.slice(0, ref.lastIndexOf('.')),
      venue: ref.slice(ref.lastIndexOf('.') + 1),
      category: 'stocks',
      product: 'spot',
      base: ref.slice(0, ref.lastIndexOf('.')),
      quote: 'CNY',
      precision: 2,
      tickSize: 0.01,
      board,
      flags,
    })
    const all = [
      stockOf('600519.XSHG', 'main'),
      stockOf('300750.XSHE', 'chinext'),
      stockOf('688981.XSHG', 'star'),
      stockOf('830799.BJSE', 'bse'),
      stockOf('000001.XSHE', 'main', ['st']),
    ]
    const directory = new Map(all.map((item) => [item.ref, item]))
    const close = (ref: string) => (ref === '600519.XSHG' ? undefined : 10.05)
    const at = (day: string) =>
      tradeRules(SPECS, (ref) => directory.get(ref), Date.parse(`${day}T10:00:00+08:00`), close)
    const rules = at('2026-10-21')
    expect(rules.priceLimit('300750.XSHE')).toEqual({ up: '12.06', down: '8.04' })
    expect(rules.priceLimit('688981.XSHG')).toEqual({ up: '12.06', down: '8.04' })
    expect(rules.priceLimit('830799.BJSE')).toEqual({ up: '13.07', down: '7.04' })
    expect(rules.priceLimit('000001.XSHE')).toEqual({ up: '11.06', down: '9.05' })
    expect(at('2026-07-03').priceLimit('000001.XSHE')).toEqual({ up: '10.55', down: '9.55' })
    // 主板没有昨收：不编；品种目录里没有的、交易所没有规则的也是 null
    expect(rules.priceLimit('600519.XSHG')).toBeNull()
    expect(rules.priceLimit(S1)).toBeNull()
    expect(tradeRules(SPECS, (ref) => directory.get(ref), Date.now()).priceLimit('300750.XSHE')).toBeNull()
  })

  it('清仓时零头一并卖，不取整', () => {
    const input = book({ positions: [position('a1', S1, '250'), position('a1', S2, '1000')] })
    const row = rowOf(run(input, portfolio('weights', [[S1, '0']], ['a1']), {}, 0), S1)
    expect(row.trade).toMatchObject({ side: 'sell', qty: '250', rounded: false })
  })

  it('卖出不超过可卖量，已挂的在途卖单先占掉一部分', () => {
    const sellable = () => ({ available: '300', t1Locked: '700', reserved: '0' })
    const input = book({ positions: [position('a1', S1, '1000')], sellable })
    // 目标 400：要卖 600，可卖 300
    const capped = rowOf(run(input, portfolio('qty', [[S1, '400']], ['a1'])), S1)
    expect(capped.avail).toBe('300')
    expect(capped.trade).toMatchObject({ side: 'sell', qty: '300', capped: true })
    // 再挂一张卖 100 的在途单：Projected 900，要卖 500，可卖 300 − 100 = 200
    const withFlight = book({
      positions: [position('a1', S1, '1000')],
      liveOrders: [order('a1', S1, 'sell', '100')],
      sellable,
    })
    const second = rowOf(run(withFlight, portfolio('qty', [[S1, '400']], ['a1'])), S1)
    expect([second.projected, second.delta]).toEqual(['900', '-500'])
    expect(second.trade).toMatchObject({ side: 'sell', qty: '200', capped: true })
  })

  it('可卖为 0（T+1 当天买入）：不出卖单，写没有可卖量', () => {
    const input = book({
      positions: [position('a1', S1, '1000')],
      sellable: () => ({ available: '0', t1Locked: '1000', reserved: '0' }),
    })
    const row = rowOf(run(input, portfolio('qty', [[S1, '400']], ['a1'])), S1)
    expect(row.trade).toBeNull()
    expect(row.noTrade).toBe('noAvail')
  })

  it('涨停价买、跌停价卖标「可能不成」；价格在区间内不标；没有规则不标', () => {
    const input = book({ positions: [position('a1', S1, '600'), position('a1', S2, '1000')] })
    const buy = portfolio('qty', [[S1, '1000']], ['a1'])
    const sell = portfolio('qty', [[S1, '100']], ['a1'])
    const limits = { priceLimit: () => ({ up: '100', down: '90' }) }
    expect(rowOf(run(input, buy, limits), S1).trade?.limit).toBe('up')
    expect(rowOf(run(input, sell, limits), S1).trade?.limit).toBeNull()
    const down = { priceLimit: () => ({ up: '120', down: '100' }) }
    expect(rowOf(run(input, sell, down), S1).trade?.limit).toBe('down')
    expect(rowOf(run(input, buy, down), S1).trade?.limit).toBeNull()
    expect(rowOf(run(input, buy), S1).trade?.limit).toBeNull()
  })

  it('费用：每笔都有费率才合计，缺一笔就不估；默认没有费率表', () => {
    const input = book({ positions: [position('a1', S1, '600'), position('a1', S2, '1000')] })
    const target = portfolio(
      'qty',
      [
        [S1, '1000'],
        [S2, '500'],
      ],
      ['a1'],
    )
    expect(run(input, target).summary).toMatchObject({ fee: null, feeKnown: false, trades: 2 })
    const fee = (trade: { qty: string; price: string }) => ({
      currency: 'CNY',
      amount: dec(trade.qty).times(dec(trade.price)).times('0.001').toFixed(),
    })
    // S1 买 400×100、S2 卖 500×50：0.001 × (40000 + 25000)
    expect(run(input, target, { fee }).summary).toMatchObject({
      fee: { currency: 'CNY', amount: '65' },
      feeKnown: true,
    })
    const partial = run(input, target, { fee: (trade) => (trade.price === '100' ? fee(trade) : null) })
    expect(partial.summary).toMatchObject({ fee: null, feeKnown: false })
  })

  it('阈值内不交易：折叠成「n 项阈值内」', () => {
    const input = book({ positions: [position('a1', S1, '600'), position('a1', S2, '1000')] })
    // S1 当前 54.55%，目标 55%：差 0.45 个百分点
    const result = run(
      input,
      portfolio(
        'weights',
        [
          [S1, '55'],
          [S2, '45'],
        ],
        ['a1'],
      ),
    )
    expect(rowOf(result, S1)).toMatchObject({ within: true, noTrade: 'within', trade: null })
    expect(result.summary.withinCount).toBe(2)
    expect(result.summary.trades).toBe(0)
    // 阈值改成 0.1：不再算阈值内，但差 5 股、10 股不到一手，仍然没有交易（原因换成不足一手）
    const tight = run(
      input,
      portfolio(
        'weights',
        [
          [S1, '55'],
          [S2, '45'],
        ],
        ['a1'],
      ),
      {},
      0.1,
    )
    expect(rowOf(tight, S1)).toMatchObject({ within: false, noTrade: 'lessThanLot' })
  })
})

describe('算不了的行：不猜', () => {
  it('没有品种规格、没有行情、名义（合约）、空头、币种不同，都不出交易，也不进基数', () => {
    const input = book({
      positions: [
        position('a1', S1, '600'),
        position('a1', S2, '-100'),
        position('a1', S3, '10'),
        position('a1', PERP, '1'),
        position('a1', 'USDONLY@x', '5'),
      ],
      specs: new Map([...SPECS, ['USDONLY@x', spec('USDONLY@x', 'stock', 'USD', '1')]]),
      prices: new Map([
        [S1, '100'],
        [S2, '50'],
        [PERP, '10'],
        ['USDONLY@x', '1'],
      ]),
    })
    const result = run(
      input,
      portfolio(
        'qty',
        [
          [S1, '700'],
          [S2, '100'],
          [S3, '20'],
          [PERP, '5'],
          ['USDONLY@x', '1'],
          ['NOSPEC@x', '10'],
        ],
        ['a1'],
      ),
    )
    expect(rowOf(result, S1).state).toBe('ok')
    expect(rowOf(result, S2).state).toBe('short')
    expect(rowOf(result, S3).state).toBe('noQuote')
    expect(rowOf(result, PERP).state).toBe('notional')
    expect(rowOf(result, 'USDONLY@x').state).toBe('otherCurrency')
    expect(rowOf(result, 'NOSPEC@x').state).toBe('noSpec')
    for (const instrument of [S2, S3, PERP, 'USDONLY@x', 'NOSPEC@x']) expect(rowOf(result, instrument).trade).toBeNull()
    // 基数只有 S1：600 × 100
    expect(result.summary.base).toBe('60000')
    expect(result.summary.skipped).toBe(5)
  })

  it('权重模式没有仓位市值：目标没有基数，写 noBase；数量模式照样出交易', () => {
    const empty = book()
    const weights = run(empty, portfolio('weights', [[S1, '50']], ['a1']))
    expect(rowOf(weights, S1)).toMatchObject({ target: null, trade: null, noTrade: 'noBase', targetWeight: 0.5 })
    expect(weights.summary.base).toBeNull()
    const qty = run(empty, portfolio('qty', [[S1, '300']], ['a1']))
    expect(rowOf(qty, S1).trade).toMatchObject({ side: 'buy', qty: '300' })
  })

  it('持有但没设目标的行不动它们', () => {
    const input = book({ positions: [position('a1', S1, '600'), position('a1', S2, '1000')] })
    const result = run(input, portfolio('weights', [[S1, '40']], ['a1']))
    expect(rowOf(result, S2)).toMatchObject({ inTarget: false, target: null, trade: null, drift: null })
    expect(result.summary.untargeted).toBe(1)
  })
})

describe('多账户：按现有仓位分', () => {
  const two = (extra: Partial<BookInput> = {}) =>
    book({
      positions: [position('a1', S1, '600'), position('a2', S1, '400'), position('a1', S2, '1000')],
      ...extra,
    })

  it('卖按各账户可卖量的比例，买按各账户仓位的比例', () => {
    const sell = rowOf(run(two(), portfolio('qty', [[S1, '500']])), S1)
    expect(sell.trade?.allocations.map((entry) => [entry.code, entry.qty])).toEqual([
      ['A', '300'],
      ['B', '200'],
    ])
    const buy = rowOf(run(two(), portfolio('qty', [[S1, '1500']])), S1)
    expect(buy.trade?.allocations.map((entry) => [entry.code, entry.qty])).toEqual([
      ['A', '300'],
      ['B', '200'],
    ])
    expect(buy.trade?.unallocated).toBe('0')
  })

  it('尾数按整手补给份额大的账户，总量不变', () => {
    // 卖 100：600:400 按比例各 60 / 40，都不到一手，一手给持仓大的 A
    const row = rowOf(run(two(), portfolio('qty', [[S1, '900']])), S1)
    expect(row.trade?.qty).toBe('100')
    expect(row.trade?.allocations.map((entry) => [entry.code, entry.qty])).toEqual([['A', '100']])
  })

  it('每个账户的卖出不超过它自己的可卖量', () => {
    const sellable = (p: { accountId: string }) => ({
      available: p.accountId === 'a1' ? '100' : '400',
      t1Locked: '0',
      reserved: '0',
    })
    const row = rowOf(run(two({ sellable }), portfolio('qty', [[S1, '500']])), S1)
    // 总可卖 500，要卖 500：A 100、B 400
    expect(row.trade?.allocations.map((entry) => [entry.code, entry.qty])).toEqual([
      ['A', '100'],
      ['B', '400'],
    ])
  })

  it('新建仓：范围里只有一个账户时全给它；多账户谁都没持有时不分配，写待选', () => {
    const single = rowOf(run(book(), portfolio('qty', [[S2, '300']], ['a2'])), S2)
    expect(single.trade?.allocations).toEqual([{ accountId: 'a2', code: 'B', name: '副账户', qty: '300', avail: null }])
    const multi = rowOf(run(book(), portfolio('qty', [[S2, '300']])), S2)
    expect(multi.trade?.allocations).toEqual([])
    expect(multi.trade?.unallocated).toBe('300')
  })

  it('只在范围内的账户里算：范围外账户的仓位与在途都不进', () => {
    const input = two({ liveOrders: [order('a2', S1, 'buy', '5000')] })
    const row = rowOf(run(input, portfolio('qty', [[S1, '1000']], ['a1'])), S1)
    expect([row.actual, row.inflight]).toEqual(['600', '0'])
  })
})

describe('与仓位簿一致（同一个聚合器）', () => {
  const input = book({
    positions: [
      position('a1', S1, '600'),
      position('a2', S1, '400'),
      position('a1', S2, '1000'),
      position('a2', S3, '50'),
    ],
    liveOrders: [order('a1', S2, 'buy', '200')],
  })

  it('当前权重等于仓位簿品种视角的权重，合计 100%，基数等于页脚合计市值', () => {
    const tree = buildBook(input, 'symbol')
    const result = run(input, portfolio('qty', [[S1, '1000']]))
    for (const { row } of tree.groups) expect(rowOf(result, row.instrument!).actualWeight).toBeCloseTo(row.weight!, 12)
    const total = result.rows.reduce((acc, row) => acc + (row.actualWeight ?? 0), 0)
    expect(total).toBeCloseTo(1, 12)
    expect(result.summary.base).toBe(tree.totals.marketValue[0].amount)
  })

  it('范围取子集时，等于只给这些账户的仓位簿', () => {
    const only = {
      ...input,
      positions: input.positions.filter((p) => p.accountId === 'a1'),
      liveOrders: input.liveOrders,
    }
    const tree = buildBook(only, 'symbol')
    const result = run(input, portfolio('qty', [[S1, '1000']], ['a1']))
    for (const { row } of tree.groups) expect(rowOf(result, row.instrument!).actualWeight).toBeCloseTo(row.weight!, 12)
  })
})

describe('splitQty', () => {
  const d = (value: string) => new D(value)
  it.each([
    [100, [110, 110], 100, 100, [100, 0]],
    [300, [600, 400], 100, 100, [200, 100]],
    [400, [150, 150, 300], 200, 1, [150, 0, 250]],
    [400, [300, 200], 200, 1, [200, 200]],
    [100, [151, 149], 100, 100, [51, 49]],
    [401, [300, 300], 200, 1, [201, 200]],
  ] as const)('按合规数量最大化 %i 股，持仓 %j', (total, held, min, step, expected) => {
    const caps = held.map((v) => new D(v))
    expect(splitQty(new D(total), caps, caps, new D(step), new D(min), caps).shares.map((v) => v.toNumber())).toEqual(
      expected,
    )
  })

  it('随机小账户逐户合规，总量不超目标且与穷举最优解一致', () => {
    let seed = 3506
    const random = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed % n
    }
    for (let trial = 0; trial < 300; trial++) {
      const step = trial % 2 ? 5 : 1,
        min = 5,
        total = random(30) + 1
      const held = Array.from({ length: 1 + random(4) }, () => 1 + random(15))
      const sell = trial % 3 !== 0
      const caps = held.map((h) => (sell ? random(h + 1) : total))
      const legal = (i: number, q: number) =>
        q === 0 ||
        (q <= caps[i] &&
          ((q >= min && (q - min) % step === 0) ||
            (sell && (q === held[i] || (step === min && q % step === held[i] % step)))))
      const best = (i: number, left: number): number => {
        if (i === held.length) return 0
        let max = 0
        for (let q = 0; q <= left; q++) if (legal(i, q)) max = Math.max(max, q + best(i + 1, left - q))
        return max
      }
      const amounts = held.map((v) => new D(v))
      const { shares, rest } = splitQty(
        new D(total),
        sell ? caps.map((v) => new D(v)) : amounts,
        caps.map((v) => (sell ? new D(v) : null)),
        new D(step),
        new D(min),
        sell ? amounts : undefined,
      )
      const sum = shares.reduce((s, q, i) => {
        expect(legal(i, q.toNumber())).toBe(true)
        return s + q.toNumber()
      }, 0)
      expect(sum).toBeLessThanOrEqual(total)
      expect(rest.toNumber()).toBe(total - sum)
      expect(sum).toBe(best(0, total))
    }
  })
  it('总量不变；每份不超过上限；零头补给还有余量的账户', () => {
    const { shares, rest } = splitQty(d('250'), [d('600'), d('400')], [d('100'), null], d('100'))
    expect(shares.map((share) => share.toFixed())).toEqual(['100', '150'])
    expect(rest.toFixed()).toBe('0')
  })
  it('上限不够时剩下的返回', () => {
    const { shares, rest } = splitQty(d('500'), [d('1'), d('1')], [d('100'), d('100')], d('100'))
    expect(shares.map((share) => share.toFixed())).toEqual(['100', '100'])
    expect(rest.toFixed()).toBe('300')
  })
  it('没有权重（没人持有）全部剩下', () => {
    expect(splitQty(d('300'), [], [], d('100')).rest.toFixed()).toBe('300')
  })
})

describe('品种目录补成规格', () => {
  const listed = {
    ref: 'SIM3USDT.SIM',
    code: 'SIM3USDT',
    symbol: 'SIM3USDT',
    venue: 'SIM',
    category: 'crypto',
    product: 'spot',
    base: 'SIM3',
    quote: 'USDT',
    precision: 3,
    tickSize: 0.001,
  } as const
  it('目录给了数量步长就用它；没给是 0（不取整）', () => {
    expect(specFromDirectory({ ...listed, qtyStep: 0.001, minQty: 0.001 })).toMatchObject({
      kind: 'spot',
      qtyStep: '0.001',
    })
    expect(specFromDirectory({ ...listed })).toMatchObject({ qtyStep: '0' })
  })
})
