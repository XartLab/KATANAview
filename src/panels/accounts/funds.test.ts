// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, type Account, type AccountSource, type AccountSummary, type VenueMeta } from '@katanaview/ledger'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import type { UsdRates } from '../ledger-tables/book-overview'
import { buildFunds, fundsCsvRows, headroomOf, openRows, type FundsRow } from './funds'

// 资金表：期望值都是手算的。

const account = (id: string, source: AccountSource, extra: Partial<Account> = {}): Account => ({
  id,
  name: `账户${id}`,
  source,
  currency: 'USDT',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 0,
  rev: 0,
  deletedAt: null,
  ...extra,
})
const item = (ccy: string, equity: string, available: string, equityUsd: string) => ({
  ccy,
  equity,
  available,
  frozen: '0',
  equityUsd,
})
const venue = (extra: Partial<VenueMeta>): VenueMeta => ({
  link: 'connected',
  linkAt: 0,
  baselined: true,
  hedge: false,
  mismatch: [],
  ...extra,
})
const held = (marginRatio: string | null, qty = '1') => ({
  instrument: 'BTCUSDT-PERP.OKX',
  mode: 'cross' as const,
  leg: 'net' as const,
  qty,
  avgPrice: '1',
  risk: { liquidationPrice: null, marginRatio, margin: null, leverage: null },
})
const okx = (id: string, extra: Partial<VenueMeta>) =>
  account(id, 'live', { external: { provider: 'okx', ref: id }, venue: venue(extra) })

// OKX 一：1 BTC 折 50,000（可用半个），10,000 USDT 折 10,010（可用 8,000）
const one = okx('一', {
  balances: {
    at: 5,
    equityUsd: '60010',
    items: [item('BTC', '1', '0.5', '50000'), item('USDT', '10000', '8000', '10010')],
  },
  positions: [held('5'), held('4'), held('1.01', '0')],
})
// OKX 二：断开了，数字停在 123
const two = okx('二', {
  link: 'disconnected',
  balances: { at: 123, equityUsd: '1001', items: [item('USDT', '1000', '1000', '1001')] },
  positions: [],
})
// QMT：只报人民币，不报折美元；7 元一美元
const three = account('三', 'live', {
  currency: 'CNY',
  external: { provider: 'qmt', ref: '三' },
  venue: venue({ balances: { at: 9, equityUsd: null, items: [item('CNY', '70000', '14000', '')] } }),
})
const CNY: UsdRates = new Map([['CNY', { usd: dec('1').div(dec('7')), from: 'ecb' as const }]])
const build = (
  accounts: Account[],
  rates: UsdRates = new Map(),
  margins: [string, Partial<AccountMarginView>][] = [],
) =>
  buildFunds({
    accounts,
    margins: new Map(
      margins.map(([id, view]) => [id, { fundsKnown: true, positions: [], priceStoppedAt: null, ...view }]),
    ) as never,
    summaries: new Map<string, AccountSummary>(),
    leaves: [],
    ratesOf: () => rates,
  })
const show = (row: FundsRow) => [row.id, row.value?.toFixed(2) ?? null, row.available?.toFixed(2) ?? null]

describe('钱在哪个交易所', () => {
  it('交易所 → 账户 → 币种，不同币先折美元再加', () => {
    const funds = build([three, two, one], CNY)
    expect(funds.currency).toBe('USD')
    expect(funds.rows.map(show)).toEqual([
      ['total', '71011.00', '36009.00'],
      ['venue:okx', '61011.00', '34009.00'],
      ['account:一', '60010.00', '33008.00'],
      ['account:一:BTC', '50000.00', '25000.00'],
      ['account:一:USDT', '10010.00', '8008.00'],
      ['account:二', '1001.00', '1001.00'],
      ['venue:qmt', '10000.00', '2000.00'],
      ['account:三', '10000.00', '2000.00'],
    ])
    expect(funds.rows[1]!.share).toBeCloseTo(61011 / 71011, 10)
    expect(funds.apart).toEqual([])
  })

  it('断开的账户照算，交易所行和合计行都写停在几点', () => {
    const { rows } = build([one, two, three], CNY)
    expect(rows.filter((row) => row.stoppedAt !== null).map((row) => [row.id, row.stoppedAt])).toEqual([
      ['total', 123],
      ['venue:okx', 123],
      ['account:二', 123],
    ])
  })

  it('没有汇率的不加进合计，单列出来，可用点名缺谁', () => {
    const funds = build([one, three])
    expect(show(funds.total)).toEqual(['total', '60010.00', '33008.00'])
    expect(funds.apart).toEqual([{ currency: 'CNY', amount: '70000' }])
    expect(funds.total.availableGap).toEqual(['账户三'])
  })

  it('没报过权益的账户：不是 0，写原因', () => {
    const { rows, total } = build([one, okx('四', {})])
    expect(rows.find((row) => row.id === 'account:四')).toMatchObject({
      value: null,
      available: null,
      why: 'notReported',
    })
    expect(total.availableGap).toEqual(['账户四'])
  })

  it('只有一种计价币就用它，不折；A 股模拟盘的可用取能花的现金', () => {
    const paper = account('五', 'paper', { currency: 'CNY', paper: { market: 'ashare' } as never })
    const funds = build([paper], new Map(), [
      ['五', { currency: 'CNY', equity: '500', available: '900', spotAvailable: '300' }],
    ])
    expect(funds.currency).toBe('CNY')
    expect(show(funds.total)).toEqual(['total', '500.00', '300.00'])
  })
})

describe('保证金余量', () => {
  it('交易所：取最紧的一份，换成跟本机同一个口径；空仓那份不算', () => {
    expect(headroomOf(one, new Map())).toEqual({ state: 'ratio', value: 0.75 })
  })
  it('有一份没报就写没报，跌到 1 是强平线，没仓位、现金账户各写各的', () => {
    expect(headroomOf(okx('x', { positions: [held('5'), held(null)] }), new Map())).toEqual({ state: 'unknown' })
    expect(headroomOf(okx('x', { positions: [held('1')] }), new Map())).toEqual({ state: 'reached' })
    expect(headroomOf(two, new Map())).toEqual({ state: 'idle' })
    expect(headroomOf(three, new Map())).toEqual({ state: 'cash' })
  })
  it('交易所行取下面最紧的账户，没报的盖过没仓位的', () => {
    expect(build([one, two, three], CNY).rows[1]!.headroom).toEqual({ state: 'ratio', value: 0.75 })
    expect(build([two, okx('x', {})]).rows[1]!.headroom).toEqual({ state: 'unknown' })
  })
})

it('收起的分组不画下面的行，导出仍是全部', () => {
  const funds = build([one, two, three, okx('四', {})], CNY)
  expect(openRows(funds.rows, (row) => row.id === 'venue:qmt').map((row) => row.id)).toEqual([
    'total',
    'venue:okx',
    'venue:qmt',
    'account:三',
  ])
  const csv = fundsCsvRows(funds, { venue: (id) => id, time: String, note: (row) => row.equity.why ?? '' })
  expect(csv).toEqual([
    ['okx', '账户一', 'BTC', '1', '0.5', '0', '50000.00', '25000.00', '75.00', '5', ''],
    ['okx', '账户一', 'USDT', '10000', '8000', '0', '10010.00', '8008.00', '75.00', '5', ''],
    ['qmt', '账户三', 'CNY', '70000', '14000', '0', '10000.00', '2000.00', '', '9', ''],
    ['okx', '账户二', 'USDT', '1000', '1000', '0', '1001.00', '1001.00', '', '123', ''],
    ['okx', '账户四', 'USDT', '', '', '', '', '', '', 'null', 'notReported'],
  ])
})
