// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { dollarPairs, dollarQuotes } from './book-usd'
import { describe, expect, it } from 'vite-plus/test'
import {
  bookLeaves,
  dec,
  type Account,
  type AccountSource,
  type AccountSummary,
  type BookInput,
  type InstrumentSpec,
  type PositionRow,
  type VenueMeta,
} from '@katanaview/ledger'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import {
  accountEquity,
  axisTicks,
  bookOverview,
  MAX_KEYS,
  pickScope,
  scopesOf,
  usdRates,
  type AccountEquity,
  type OverviewBy,
  type UsdRates,
} from './book-overview'

// 仓位簿头部的合计：期望值都是手算的。

const BTC = 'BTCUSDT-PERP.OKX'
const BTC_SPOT = 'BTCUSDT.OKX'
const BTC_COIN = 'BTCUSD-PERP.OKX'
const ETH = 'ETHUSDT-PERP.OKX'
const STOCK = '600519.XSHG'

const account = (id: string, source: AccountSource = 'paper', extra: Partial<Account> = {}): Account => ({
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
const spec = (ref: string, kind: InstrumentSpec['kind'], base: string, quote: string, contractSize = '1') => ({
  ref,
  kind,
  base,
  quote,
  tickSize: '0.01',
  contractSize,
  qtyStep: '0',
  allowShort: true,
  rev: 0,
  deletedAt: null,
})
const specs = new Map<string, InstrumentSpec>(
  [
    spec(BTC, 'linear', 'BTC', 'USDT'),
    spec(BTC_SPOT, 'spot', 'BTC', 'USDT'),
    spec(BTC_COIN, 'inverse', 'BTC', 'USD', '100'),
    spec(ETH, 'linear', 'ETH', 'USDT'),
    spec(STOCK, 'stock', '600519', 'CNY'),
  ].map((row) => [row.ref, row]),
)
const position = (accountId: string, instrument: string, qty: string): PositionRow => ({
  accountId,
  instrument,
  leg: 'net',
  qty,
  avgPrice: '1',
  lots: [{ id: `${accountId}${instrument}`, direction: dec(qty).gt(0) ? 'long' : 'short', qty, price: '1', time: 1 }],
  realizedPnl: [],
  fees: [],
})
const PRICES = new Map([
  [BTC, '100'],
  [BTC_SPOT, '100'],
  [BTC_COIN, '100'],
  [ETH, '10'],
  [STOCK, '1400'],
])
const leavesOf = (positions: PositionRow[], prices: BookInput['prices'] = PRICES, more = specs) =>
  bookLeaves({
    positions,
    liveOrders: [],
    accounts: [account('a'), account('b')],
    specs: more,
    prices,
    classOf: () => null,
  })
const rates = (list: Record<string, string>): UsdRates =>
  new Map(Object.entries(list).map(([code, usd]) => [code, { usd: dec(usd), from: 'okx' as const }]))
const equity = (
  id: string,
  amount: string | null,
  currency = 'USDT',
  stoppedAt: number | null = null,
): AccountEquity => ({
  id,
  name: id,
  amount: amount === null ? null : { currency, amount },
  why: amount === null ? 'notReported' : null,
  stoppedAt,
  stoppedBy: stoppedAt === null ? null : 'link',
})
const overview = (
  positions: PositionRow[],
  equities: AccountEquity[] = [],
  {
    by = 'base',
    use = rates({}),
    prices = PRICES,
  }: { by?: OverviewBy; use?: UsdRates; prices?: BookInput['prices'] } = {},
) => bookOverview({ leaves: leavesOf(positions, prices), specs, equities, rates: use, by })
const segments = (view: ReturnType<typeof overview>) =>
  view.segments.map((row) => [row.side, row.base, row.value.toFixed()])

describe('空、净、多', () => {
  // 甲：多 3 BTC 永续（300）、多 2 BTC 现货（200）、空 5 ETH（−50）；乙：空 1 BTC 永续（−100）
  const positions = [
    position('a', BTC, '3'),
    position('a', BTC_SPOT, '2'),
    position('a', ETH, '-5'),
    position('b', BTC, '-1'),
  ]

  it('按币：现货和永续并成一个币，多和空各算各的、不互相抵掉', () => {
    const view = overview(positions)
    expect(segments(view)).toEqual([
      ['long', 'BTC', '500'],
      ['short', 'BTC', '-100'],
      ['short', 'ETH', '-50'],
    ])
    expect([view.short, view.net, view.long].map((value) => value.toFixed())).toEqual(['-150', '350', '500'])
    expect(view.currency).toBe('USDT')
  })

  it('按合约：分得更细，三个合计跟按币一样', () => {
    const view = overview(positions, [], { by: 'instrument' })
    expect(segments(view)).toEqual([
      ['long', BTC, '300'],
      ['long', BTC_SPOT, '200'],
      ['short', BTC, '-100'],
      ['short', ETH, '-50'],
    ])
    expect([view.short, view.net, view.long].map((value) => value.toFixed())).toEqual(['-150', '350', '500'])
  })

  it('一段写得出是哪几个账户合成的，点它换到里面最大的那个合约', () => {
    const [first] = overview([...positions, position('b', BTC_SPOT, '1')]).segments
    expect(first!.accounts.map((row) => [row.name, row.value.toFixed()])).toEqual([
      ['账户a', '500'],
      ['账户b', '100'],
    ])
    expect(first!.instrument).toBe(BTC)
  })

  it('反向合约按美元面值算，不把币的个数当成钱', () => {
    // 5 张 × 100 美元 = 500 美元
    expect(segments(overview([position('a', BTC_COIN, '5')]))).toEqual([['long', 'BTC', '500']])
  })

  it('没有行情的仓位不当成 0，数出有几个', () => {
    const view = overview(positions, [], { prices: new Map([[BTC, '100']]) })
    expect(view.unpriced).toBe(2)
    expect(view.long.toFixed()).toBe('300')
  })

  it('品种太多时小头并成一段，合计不变', () => {
    const many = new Map(specs)
    const list: PositionRow[] = []
    const prices = new Map<string, string>()
    for (let n = 1; n <= MAX_KEYS + 4; n += 1) {
      const ref = `C${n}USDT-PERP.OKX`
      many.set(ref, spec(ref, 'linear', `C${n}`, 'USDT'))
      prices.set(ref, String(n))
      list.push(position('a', ref, '1'))
    }
    const view = bookOverview({
      leaves: leavesOf(list, prices, many),
      specs: many,
      equities: [],
      rates: rates({}),
      by: 'base',
    })
    // 1+2+3+4 并起来
    expect(view.segments).toHaveLength(MAX_KEYS + 1)
    expect(view.segments.at(-1)).toMatchObject({ base: null, folded: 4 })
    expect(view.segments.at(-1)!.value.toFixed()).toBe('10')
    expect(view.segments.reduce((sum, row) => sum.plus(row.value), dec('0')).toFixed()).toBe(view.long.toFixed())
  })
})

describe('折算', () => {
  it('不止一种计价币：先折美元再加', () => {
    const view = overview(
      [position('a', BTC, '1'), position('b', STOCK, '1')],
      [equity('a', '1000'), equity('b', '7000', 'CNY')],
      { use: rates({ USDT: '0.99', CNY: '0.14' }) },
    )
    expect(view.currency).toBe('USD')
    // 1000 × 0.99 + 7000 × 0.14
    expect(view.equity!.toFixed()).toBe('1970')
    // 100 × 0.99 + 1400 × 0.14
    expect(view.long.toFixed()).toBe('295')
    expect(view.rates.map((row) => row.currency)).toEqual(['USDT', 'CNY'])
  })

  it('折不出来的分开列，不按 1 比 1 加进去', () => {
    const view = overview([position('b', STOCK, '1')], [equity('a', '1000'), equity('b', '7000', 'CNY')], {
      use: rates({ USDT: '0.99' }),
    })
    expect(view.equity!.toFixed()).toBe('990')
    expect(view.long.toFixed()).toBe('0')
    expect(view.apart).toEqual({
      equity: [{ currency: 'CNY', amount: '7000' }],
      positions: [{ currency: 'CNY', amount: '1400' }],
    })
  })

  it('只有一种计价币就用它，不需要汇率', () => {
    const view = overview([], [equity('a', '1000'), equity('b', '500')])
    expect([view.currency, view.equity!.toFixed()]).toEqual(['USDT', '1500'])
  })

  it('价从哪来：现货现价优先，其次交易所自己折的，法币用日参考价；都没有就没有', () => {
    const venue = {
      link: 'connected',
      balances: {
        at: 1,
        equityUsd: '50000',
        items: [
          { ccy: 'BTC', equity: '0.5', available: '0.5', frozen: '0', equityUsd: '50000' },
          { ccy: 'USDT', equity: '10', available: '10', frozen: '0', equityUsd: '9' },
        ],
      },
    } as unknown as VenueMeta
    const out = usdRates({
      currencies: ['USD', 'USDT', 'BTC', 'CNY', 'DOGE'],
      accounts: [account('a', 'sim', { venue })],
      spot: new Map([['USDT', '0.999']]),
      quotes: new Map([['USDCNY.FX', { last: 8 }]]),
      nameOf: () => '美元兑人民币 · 欧洲央行日参考折算 2026-12-29',
    })
    expect([...out].map(([code, rate]) => [code, rate.usd.toFixed(), rate.from, rate.date])).toEqual([
      ['USDT', '0.999', 'okx', undefined],
      ['BTC', '100000', 'venue', undefined],
      ['CNY', '0.125', 'ecb', '2026-12-29'],
    ])
  })
})

describe('一个账户的权益', () => {
  const venue = (link: VenueMeta['link'], equityUsd: string | null) =>
    ({ link, linkAt: 5, balances: { at: 77, equityUsd, items: [] } }) as unknown as VenueMeta
  const summary = (balance: string, funded = true): AccountSummary => ({
    accountId: 'a',
    currency: 'USDT',
    balance,
    closedPnl: [],
    fees: [],
    cashflows: funded ? [{ currency: 'USDT', amount: balance }] : [],
  })
  const margin = (extra: Partial<AccountMarginView>) =>
    ({ currency: 'USDT', equity: '120', fundsKnown: true, priceStoppedAt: null, ...extra }) as AccountMarginView

  it('断开的交易所账户用最后一次报的数，写停在几点', () => {
    const row = accountEquity(account('a', 'live', { venue: venue('disconnected', '900') }), undefined, undefined, [])
    expect(row).toMatchObject({
      amount: { currency: 'USD', amount: '900' },
      stoppedAt: 77,
      stoppedBy: 'link',
      why: null,
    })
    const live = accountEquity(account('a', 'live', { venue: venue('connected', '900') }), undefined, undefined, [])
    expect(live.stoppedAt).toBeNull()
  })

  it('A 股通道只报人民币总资产：按人民币收；账户币种不是它就不猜', () => {
    const items = [{ ccy: 'CNY', equity: '5000', cash: '100', available: '100', frozen: '0', equityUsd: '0' }]
    const link = { link: 'connected', linkAt: 5, balances: { at: 77, equityUsd: null, items } } as unknown as VenueMeta
    const stock = { ...account('a', 'live', { venue: link }), currency: 'CNY' }
    expect(accountEquity(stock, undefined, undefined, [])).toMatchObject({
      amount: { currency: 'CNY', amount: '5000' },
      why: null,
    })
    expect(accountEquity(account('a', 'live', { venue: link }), undefined, undefined, []).why).toBe('notReported')
  })

  it('交易所没报过权益：点名缺它，不当成 0', () => {
    const row = accountEquity(account('a', 'live', { venue: venue('connected', null) }), undefined, undefined, [])
    expect(row).toMatchObject({ amount: null, why: 'notReported' })
    const total = overview([], [row, equity('b', '10')])
    expect(total.equity!.toFixed()).toBe('10')
    expect(total.accounts.filter((item) => item.why !== null).map((item) => item.id)).toEqual(['a'])
  })

  it('一个都读不到：合计是没有，不是 0', () => {
    expect(overview([], [equity('a', null)]).equity).toBeNull()
  })

  it('模拟账户取服务的快照；快照还没到不拿余额顶', () => {
    expect(accountEquity(account('a'), summary('100'), margin({ priceStoppedAt: 9 }), [])).toMatchObject({
      amount: { currency: 'USDT', amount: '120' },
      stoppedAt: 9,
      stoppedBy: 'price',
    })
    expect(accountEquity(account('a'), summary('100'), undefined, []).why).toBe('reading')
    expect(accountEquity(account('a'), summary('100'), margin({ equity: null }), []).why).toBe('noPrice')
  })

  it('手工账户：余额加浮动盈亏；没记过资金、有仓位没行情的都算不出', () => {
    const manual = account('a', 'manual')
    const leaves = leavesOf([position('a', BTC, '1')])
    // 100 + 1 × (100 − 1)
    expect(accountEquity(manual, summary('100'), undefined, leaves).amount?.amount).toBe('199')
    expect(accountEquity(manual, summary('0', false), undefined, leaves).why).toBe('noFunds')
    expect(accountEquity(manual, summary('100'), undefined, leavesOf([position('a', BTC, '1')], new Map())).why).toBe(
      'noPrice',
    )
  })
})

describe('模拟和实盘分开', () => {
  const accounts = [account('p'), account('l', 'live'), account('old', 'replay', { archivedAt: 1 })]

  it('有哪几组：归档的不算；OKX 模拟盘和本机模拟是一组', () => {
    expect(scopesOf([...accounts, account('demo', 'sim')])).toEqual(['live', 'sim'])
  })
  it('没选过：取第一组有持仓的；选过的照选；选的那组没了就重新挑', () => {
    expect(pickScope('', accounts, new Set(['p']))).toBe('sim')
    expect(pickScope('', accounts, new Set())).toBe('live')
    expect(pickScope('live', accounts, new Set(['p']))).toBe('live')
    expect(pickScope('replay', accounts, new Set(['p']))).toBe('sim')
  })
})

it('刻度：含 0，落在两端之内，步长是 1、2、5 乘整十', () => {
  expect(axisTicks(-118, 698)).toEqual([0, 200, 400, 600])
  expect(axisTicks(-50, 100, 5)).toEqual([-50, 0, 50, 100])
  expect(axisTicks(0, 0)).toEqual([0])
})

it('自动找已接入现货目录中的直盘与倒数，在两腿都有报价时才用交叉价', () => {
  const pair = (ref: string, base: string, quote: string) => ({
    ref,
    base,
    quote,
    product: 'spot' as const,
    category: 'crypto' as const,
  })
  const directory = [
    pair('USDC-USD.X', 'USDC', 'USD'),
    pair('USDC-USD.Y', 'USDC', 'USD'),
    pair('BTC-USDC.X', 'BTC', 'USDC'),
    pair('USD-JPY.Z', 'USD', 'JPY'),
    pair('BTC-USD.Y', 'BTC', 'USD'),
    { ...pair('BTC-PERP.Y', 'BTC', 'USD'), product: 'perp' as const },
    { ...pair('USDCNY.FX', 'USD', 'CNY'), category: 'forex' as const },
    pair('ETH-USD.Z', 'ETH', 'USD'),
  ]
  const currencies = ['BTC', 'JPY', 'CNY', 'USDC']
  const { paths, refs } = dollarPairs(currencies, directory, new Set(['USDCNY.FX']))
  expect(refs).not.toContain('USDCNY.FX')
  expect(refs).not.toContain('BTC-PERP.Y')
  expect(refs).not.toContain('ETH-USD.Z')
  const prices = new Map([
    ['USDC-USD.X', '0'],
    ['USDC-USD.Y', '0.99'],
    ['BTC-USDC.X', '43000'],
    ['USD-JPY.Z', '125'],
  ])
  const run = () => usdRates({ currencies, accounts: [], ...dollarQuotes(paths, prices) })
  expect(run().get('USDC')).toMatchObject({ from: 'spot', ref: 'USDC-USD.Y' })
  expect(run().get('JPY')?.usd.toFixed()).toBe('0.008')
  expect(run().get('BTC')?.usd.toFixed()).toBe('42570')
  expect(run().has('CNY')).toBe(false)
  prices.delete('USDC-USD.Y')
  expect(run().has('BTC')).toBe(false)
  prices.set('BTC-USD.Y', '42812')
  expect(run().get('BTC')?.usd.toFixed()).toBe('42812')
})
