// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import { dec, type Account, type BookInput, type InstrumentSpec, type PositionRow } from '@katanaview/ledger'
import { bookOverview, usdRates } from '../../ledger-tables/book-overview'
import { exposureLeaves, portfolioExposure, type ExposureBy } from './portfolio-exposure'

const BTC = 'BTCUSDT-PERP.OKX'
const SPOT = 'BTCUSDT.BINANCE'
const INVERSE = 'BTCUSD-PERP.OKX'
const STOCK = '600519.XSHG'
const account = (id: string, source: Account['source'], archivedAt: number | null = null): Account => ({
  id,
  name: '同名账户',
  source,
  currency: 'USDT',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt,
  createdAt: 0,
  rev: 0,
  deletedAt: null,
})
const spec = (ref: string, kind: InstrumentSpec['kind'], quote: string, contractSize = '1'): InstrumentSpec => ({
  ref,
  kind,
  base: kind === 'stock' ? '600519' : 'BTC',
  quote,
  contractSize,
  tickSize: '0.01',
  qtyStep: '1',
  allowShort: true,
  rev: 0,
  deletedAt: null,
})
const position = (
  accountId: string,
  instrument: string,
  qty: string,
  leg: PositionRow['leg'] = 'net',
): PositionRow => ({
  accountId,
  instrument,
  qty,
  leg,
  avgPrice: '1',
  lots: [{ id: accountId + instrument + leg, direction: dec(qty).gt(0) ? 'long' : 'short', qty, price: '1', time: 1 }],
  realizedPnl: [],
  fees: [],
})
const specs = new Map([
  [BTC, spec(BTC, 'linear', 'USDT')],
  [SPOT, spec(SPOT, 'spot', 'USDT')],
  [INVERSE, spec(INVERSE, 'inverse', 'USD', '100')],
  [STOCK, spec(STOCK, 'stock', 'CNY')],
])
function read(positions: PositionRow[], by: ExposureBy = 'base', usdt?: string, unpriced?: string) {
  const input: BookInput = {
    accounts: [
      account('a', 'paper'),
      account('b', 'sim'),
      account('l', 'live'),
      account('r', 'replay'),
      account('m', 'manual'),
      account('old', 'sim', 1),
    ],
    positions,
    liveOrders: [],
    specs,
    prices: new Map([...specs.keys()].filter((ref) => ref !== unpriced).map((ref) => [ref, '100'])),
    classOf: () => null,
  }
  const leaves = exposureLeaves(input, 'sim')
  const rates = usdRates({ currencies: ['USDT'], accounts: [], spot: new Map(usdt ? [['USDT', usdt]] : []) })
  const overview = bookOverview({ leaves, specs, equities: [], rates, by: 'base' })
  return portfolioExposure(leaves, specs, overview, by)
}
const values = (totals: ReturnType<typeof portfolioExposure>['totals']) =>
  totals ? [totals.long, totals.short, totals.net, totals.gross].map((v) => v.toFixed()) : null

it('两个同名模拟账户按 ID 穿透，排除实盘、回放、手工和归档账户', () => {
  const result = read([
    position('a', BTC, '3'),
    position('b', BTC, '-1'),
    ...['l', 'r', 'm', 'old'].map((id) => position(id, BTC, '50')),
  ])
  expect(values(result.totals)).toEqual(['300', '-100', '200', '400'])
  expect(result.groups[0]).toMatchObject({ name: 'BTC', accounts: 2, currency: 'USDT' })
  expect(result.groups[0].members.map(({ leaf }) => leaf.account.id)).toEqual(['a', 'b'])
})

it('多空两条腿净额为零时总敞口仍保留，两条腿只计一个账户', () => {
  const result = read([position('a', BTC, '3', 'long'), position('a', BTC, '-3', 'short')])
  expect(values(result.groups[0].totals)).toEqual(['300', '-300', '0', '600'])
  expect(result.groups[0].accounts).toBe(1)
  expect(result.groups[0].members).toHaveLength(2)
})

it('同一标的跨市场折价后合并，反向合约用美元面值；换分组不会改变总额', () => {
  const positions = [position('a', SPOT, '2'), position('b', INVERSE, '-1')]
  const base = read(positions, 'base', '0.97')
  expect(base.groups).toHaveLength(1)
  expect(values(base.groups[0].totals)).toEqual(['194', '-100', '94', '294'])
  const markets = read(positions, 'market', '0.97')
  expect(markets.groups.map((row) => row.name)).toEqual(['BINANCE', 'OKX'])
  const instruments = read(positions, 'instrument', '0.97')
  expect(instruments.groups.map((row) => row.name)).toEqual([SPOT, INVERSE])
  expect(values(markets.totals)).toEqual(values(base.totals))
  expect(values(instruments.totals)).toEqual(values(base.totals))
})

it('USDT 缺汇率按原币单列，不与 USD 平价相加；全缺汇率时主币合计为空', () => {
  const mixed = read([position('a', SPOT, '2'), position('b', INVERSE, '-1')])
  expect(values(mixed.totals)).toEqual(['0', '-100', '-100', '100'])
  expect(mixed.included).toBe(1)
  expect(mixed.groups[1]).toMatchObject({ apart: true, currency: 'USDT' })
  expect(values(mixed.groups[1].totals)).toEqual(['200', '0', '200', '200'])
  const apart = read([position('a', STOCK, '100'), position('b', SPOT, '2')])
  expect(apart.totals).toBeNull()
  expect(apart.groups.map((row) => row.currency)).toEqual(['CNY', 'USDT'])
})

it('缺行情和无规格持仓仍可定位，未知敞口不显示为零', () => {
  const missing = read([position('a', BTC, '3'), position('b', 'UNKNOWN.SIM', '1')], 'base', undefined, BTC)
  expect(missing.totals).toBeNull()
  expect(missing.included).toBe(0)
  expect(missing.groups).toHaveLength(2)
  for (const row of missing.groups) {
    expect(row.missing).toBe(1)
    expect(row.totals).toBeNull()
  }
  const partial = read([position('a', BTC, '3'), position('b', SPOT, '2')], 'base', undefined, BTC)
  expect(values(partial.totals)).toEqual(['200', '0', '200', '200'])
  expect(partial.groups[0].missing).toBe(1)
})
