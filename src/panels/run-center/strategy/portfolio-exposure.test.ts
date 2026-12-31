// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/test-locale'
import { allocatedNotional } from './portfolio-capital'
import { expect, it } from 'vite-plus/test'
import { dec, type Account, type BookInput, type InstrumentSpec, type PositionRow } from '@katanaview/ledger'
import { bookOverview, usdRates } from '../../ledger-tables/book-overview'
import { strategyLots } from '../../ledger-tables/strategy-lots'
import { UNKNOWN_OWNER, type Owner } from '../../ledger-tables/attribution'
import { exposureLeaves, portfolioExposure, portfolioStress, type ExposureBy } from './portfolio-exposure'
import { stressHistory, stressPairs } from './portfolio-stress-history'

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
function read(
  positions: PositionRow[],
  by: ExposureBy = 'base',
  usdt?: string,
  unpriced?: string,
  options: { classOf?: BookInput['classOf']; usdCny?: number; ownerOf?: (id: string) => Owner } = {},
) {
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
    classOf: options.classOf ?? ((ref) => (ref === STOCK ? 'stocks' : specs.has(ref) ? 'crypto' : null)),
  }
  const leaves = exposureLeaves(input, 'sim')
  const rates = usdRates({
    currencies: ['USDT', 'CNY'],
    accounts: [],
    spot: new Map(usdt ? [['USDT', usdt]] : []),
    quotes: options.usdCny ? new Map([['USDCNY.FX', { last: options.usdCny }]]) : undefined,
  })
  const overview = bookOverview({ leaves, specs, equities: [], rates, by: 'base' })
  return portfolioExposure(
    leaves,
    specs,
    overview,
    by,
    options.ownerOf && strategyLots(positions, specs, options.ownerOf),
  )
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

const mixedMarkets = [
  position('a', SPOT, '2'),
  position('b', BTC, '-1'),
  position('b', INVERSE, '-1'),
  position('a', STOCK, '3'),
]

it('按资产类别跨市场汇总，原计价币在折为美元后仍保留各自成分', () => {
  const run = (by: ExposureBy) => read(mixedMarkets, by, '0.97', undefined, { usdCny: 5 })
  const classes = run('assetClass')
  expect(classes.groups.map((row) => row.name)).toEqual(['crypto', 'stocks'])
  expect(values(classes.groups[0].totals)).toEqual(['194', '-197', '-3', '391'])
  expect(classes.groups[0].accounts).toBe(2)
  expect(values(classes.groups[1].totals)).toEqual(['60', '0', '60', '60'])
  const currencies = run('currency')
  expect(currencies.groups.map((row) => [row.name, row.currency])).toEqual([
    ['USDT', 'USD'],
    ['USD', 'USD'],
    ['CNY', 'USD'],
  ])
  const [usdt, usd] = currencies.groups
  expect(values(usdt.totals)).toEqual(['194', '-97', '97', '291'])
  expect(usdt.members.map(({ market, sourceCurrency }) => [market, sourceCurrency])).toEqual([
    ['BINANCE', 'USDT'],
    ['OKX', 'USDT'],
  ])
  expect(usd.members[0].leaf.instrument).toBe(INVERSE)
  expect(values(usd.totals)).toEqual(['0', '-100', '-100', '100'])
  for (const result of [classes, currencies, run('instrument'), run('market'), run('base')]) {
    expect(values(result.totals)).toEqual(['254', '-197', '57', '451'])
    expect(result.included).toBe(4)
  }
})

it('汇率缺失时同类资产按原币拆开，不用已折算的展示币重命名或重置选中的原币', () => {
  const classes = read(mixedMarkets, 'assetClass')
  expect(classes.groups.map(({ name, currency, apart }) => [name, currency, apart])).toEqual([
    ['crypto', 'USD', false],
    ['stocks', 'CNY', true],
    ['crypto', 'USDT', true],
  ])
  expect(values(classes.groups[2].totals)).toEqual(['200', '-100', '100', '300'])
  const missing = read(mixedMarkets, 'currency')
  expect(values(missing.totals)).toEqual(['0', '-100', '-100', '100'])
  expect(missing.included).toBe(1)
  const restored = read(mixedMarkets, 'currency', '0.97')
  const usdt = missing.groups.find((row) => row.name === 'USDT')!
  expect(restored.groups.find((row) => row.key === usdt.key)).toMatchObject({ currency: 'USD', apart: false })
  expect(restored.groups.find((row) => row.name === 'CNY')).toMatchObject({ currency: 'CNY', apart: true })
  expect(values(restored.totals)).toEqual(['194', '-197', '-3', '391'])
})

it('目录缺失、未知分类或选项 all 均归入未分类，反向合约缺行情也不改用结算币', () => {
  const unknown = read(mixedMarkets.slice(0, 3), 'assetClass', '0.97', undefined, {
    classOf: (ref) => (ref === BTC ? 'all' : ref === SPOT ? null : 'unsupported'),
  })
  expect(unknown.groups).toHaveLength(1)
  expect(unknown.groups[0].name).toBe('unclassified')
  expect(values(unknown.groups[0].totals)).toEqual(['194', '-197', '-3', '391'])
  const unpriced = read([position('b', INVERSE, '-1')], 'currency', undefined, INVERSE)
  expect(unpriced.groups[0]).toMatchObject({ name: 'USD', totals: null, missing: 1 })
  expect(unpriced.groups[0].members[0].leaf.currency).toBe('BTC')
})

it('共享账户按剩余开仓批次分配敞口，手动、缺归属与数量不符的持仓不冒认策略', () => {
  const owned = position('a', BTC, '5')
  owned.lots = ['A', 'B', 'manual', '?'].map((id, i) => ({ ...owned.lots[0], id, qty: i === 0 ? '2' : '1' }))
  const bad = position('b', BTC, '2')
  bad.lots = [{ ...owned.lots[1], qty: '1' }]
  const out = read([owned, bad], 'strategy', undefined, undefined, {
    ownerOf: (id) =>
      id === '?' ? UNKNOWN_OWNER : id === 'manual' ? { kind: 'human', name: null } : { kind: 'strategy', name: id },
  })
  expect(out.included).toBe(2)
  expect(values(out.totals)).toEqual(['700', '0', '700', '700'])
  expect(Object.fromEntries(out.groups.map((g) => [g.name, g.totals?.gross.toFixed()]))).toEqual({
    'strategy:A': '200',
    'strategy:B': '100',
    human: '100',
    unknown: '300',
  })
  const entry = out.groups.find((g) => g.name === 'strategy:B')!.members[0]
  expect(entry.leaf.qty).toBe('1')
  expect(entry.holding.qty).toBe('5')
  expect(entry.leaf.id).not.toBe(entry.holding.id)
})

it('按分币种折算浮盈，反向合约的基础币缺价时不把结算币当成报价币', () => {
  const short = position('b', BTC, '-1')
  short.lots = short.lots.map((lot) => ({ ...lot, qty: '1' }))
  const legs = [position('a', BTC, '3'), short]
  const result = read(legs)
  expect(result.groups[0].floating?.toFixed()).toBe('198')
  const mixed = read([...legs, position('a', STOCK, '1')], 'currency', '0.97')
  expect(mixed.groups.find((r) => r.name === 'USDT')?.floating?.toFixed()).toBe('192.06')
  expect(mixed.groups.find((r) => r.name === 'CNY')?.floating?.toFixed()).toBe('99')
  expect(read([position('a', INVERSE, '1')]).groups[0].floating).toBeNull()
  expect(read(legs, 'base', undefined, BTC).groups[0].floating).toBeNull()
})
it('持仓限额按未轧差名义价值比较，缺价、缺汇率或不在同一计价币时不算占用', () => {
  const leaves = read([position('a', BTC, '3'), position('b', BTC, '-1')]).groups[0].members.map((m) => m.leaf)
  expect(allocatedNotional(leaves, specs, 'USDT', '500')?.usage).toBeCloseTo(0.8)
  expect(allocatedNotional(leaves, specs, 'CNY', '500')).toBeNull()
  expect(allocatedNotional([{ ...leaves[0], stoppedAt: 5 }], specs, 'USDT', '500')).toBeNull()
  expect(allocatedNotional(leaves, specs, 'USDT', '0')?.usage).toBeNull()
})

it('估值与归属缺口逐笔标明依据，汇率恢复后只移除汇率缺口', () => {
  const positions = [position('a', STOCK, '100'), position('b', SPOT, '1'), position('b', 'UNKNOWN.SIM', '1')]
  const run = (usdCny?: number) =>
    read(positions, 'strategy', undefined, SPOT, { usdCny, ownerOf: () => UNKNOWN_OWNER }).groups.flatMap(
      (g) => g.members,
    )
  const gaps = (code: string, fx?: number) => run(fx).find((row) => row.leaf.instrument === code)?.issues
  expect(gaps('UNKNOWN.SIM')).toContain('spec')
  expect(gaps(SPOT)).toContain('price')
  expect(gaps(STOCK)).toContain('owner')
  const mixed = [position('a', STOCK, '100'), position('b', SPOT, '1')]
  const stockGap = (fx?: number) =>
    read(mixed, 'currency', '1', undefined, { usdCny: fx }).groups.find((g) => g.name === 'CNY')?.members[0].issues
  expect(stockGap()).toEqual(['rate'])
  expect(stockGap(5)).toEqual([])
})

const simulated = 'BTCUSDT-PERP.SIM'
const stressSpecs = new Map(specs)
stressSpecs.set(simulated, spec(simulated, 'linear', 'USDT', '2'))
const stressRates = usdRates({
  currencies: ['CNY', 'USDT', 'BTC'],
  accounts: [],
  spot: new Map([
    ['USDT', '0.8'],
    ['BTC', '100'],
  ]),
  quotes: new Map([['USDCNY.FX', { last: 8 }]]),
})

function stressLeaves(rows: PositionRow[]) {
  const positions = rows.map((row) => {
    const avgPrice = row.instrument === simulated ? '80' : '100'
    const lots = row.lots.map((lot) => ({ ...lot, price: avgPrice, qty: dec(lot.qty).abs().toFixed() }))
    return { ...row, avgPrice, lots }
  })
  return exposureLeaves(
    {
      accounts: [account('a', 'paper'), account('b', 'sim')],
      positions,
      liveOrders: [],
      specs: stressSpecs,
      prices: new Map(positions.map((p) => [p.instrument, '100'])),
      classOf: (ref) => (ref === STOCK ? 'stocks' : 'crypto'),
    },
    'sim',
  )
}

it('价格和汇率共同冲击时，A 股、现货与模拟空头按持仓、同名账户和资产重分组可核对，合约不按本金计汇损', () => {
  const rows = stressLeaves([position('a', STOCK, '100'), position('a', SPOT, '1'), position('b', simulated, '-3')])
  for (const by of ['position', 'account', 'asset'] as const) {
    const report = portfolioStress(rows, stressSpecs, stressRates, { by, unit: 'USD', pricePct: -20, fxPct: 10 })!
    expect(report.missing).toBe(0)
    expect(report.groups).toHaveLength(by === 'position' ? 3 : 2)
    // CNY: 100 × 100 → 8,000；USDT: 现货 100 → 80，模拟空头浮亏 120 → 0。
    expect(report.total?.price.toFixed()).toBe('170')
    expect(report.total?.fx.toFixed()).toBe('-106.4')
    expect(report.total?.loss.toFixed()).toBe('63.6')
    expect(report.groups.reduce((sum, g) => sum.plus(g.result!.loss), dec('0')).toFixed()).toBe('63.6')
    const hedge = report.groups.find((g) => g.members.some((m) => m.leaf.instrument === simulated))!
    expect(hedge.result?.loss.toFixed()).toBe(by === 'asset' ? '-86.4' : '-96')
    if (by === 'position') expect(hedge.result?.fx.toFixed()).toBe('0')
  }
})

it('反向合约空头按张数、面值和倒数价算基础币，再按压力后的结算币汇率折算，不能把美元面值当浮盈', () => {
  const rows = stressLeaves([position('b', INVERSE, '-3')])
  const params = { by: 'position' as const, pricePct: -20, fxPct: -20, unit: 'USD' }
  const usd = portfolioStress(rows, stressSpecs, stressRates, params)!
  // -3 × 100 × (1/100 - 1/80) = +0.75 BTC。展示币为 BTC 时没有额外汇率变化。
  expect(usd.total?.price.toFixed()).toBe('-75')
  expect(usd.total?.fx.toFixed()).toBe('15')
  expect(usd.total?.loss.toFixed()).toBe('-60')
  expect(portfolioStress(rows, stressSpecs, new Map(), { ...params, unit: 'BTC' })!.total?.loss.toFixed()).toBe('-0.75')
  expect(portfolioStress(rows, stressSpecs, new Map(), params)!.groups[0].members[0].issue).toBe('rate')
})

it('缺价、缺汇率、未知乘数或失效持仓会暂停所属分组和总额，保留其他账户的有效贡献', () => {
  const rows = stressLeaves([position('a', STOCK, '100'), position('a', SPOT, '1'), position('b', simulated, '-3')])
  const params = { by: 'account' as const, pricePct: -20, fxPct: 0, unit: 'USD' }
  const rates = new Map(stressRates)
  rates.delete('CNY')
  const partial = portfolioStress(
    rows.map((leaf) => (leaf.instrument === SPOT ? { ...leaf, mark: null } : leaf)),
    stressSpecs,
    rates,
    params,
  )!
  expect(partial.missing).toBe(2)
  expect(partial.total).toBeNull()
  expect(partial.groups.find((g) => g.key === 'b')?.result?.loss.toFixed()).toBe('-96')
  const stopped = partial.groups.find((g) => g.key === 'a')!
  expect(stopped.result).toBeNull()
  expect(stopped.members.map((m) => m.issue)).toEqual(expect.arrayContaining(['price', 'rate']))
  const broken = new Map(stressSpecs)
  broken.set(simulated, spec(simulated, 'linear', 'USDT', '0'))
  const blocked = portfolioStress(
    rows.map((leaf) => (leaf.instrument === SPOT ? { ...leaf, stoppedAt: 1 } : leaf)),
    broken,
    stressRates,
    params,
  )!
  expect(blocked.missing).toBe(2)
  expect(blocked.groups.every((g) => !g.result)).toBe(true)
  expect(portfolioStress(rows, stressSpecs, stressRates, { ...params, pricePct: -100 })).toBeNull()
})

const dayMs = 86_400_000
const bars = (value: (i: number) => number) =>
  Array.from({ length: 22 }, (_, i) => ({ settleAt: i * dayMs, close: String(value(i)) }))
const fxPairs = [
  { ref: 'USDCNY.SIM', category: 'forex', product: 'spot', base: 'USD', quote: 'CNY' },
  { ref: 'USDTUSD.SIM', category: 'crypto', product: 'spot', base: 'USDT', quote: 'USD' },
  { ref: 'BTCUSD.SIM', category: 'crypto', product: 'spot', base: 'BTC', quote: 'USD' },
] as const
function historicalBook() {
  return {
    leaves: stressLeaves([position('a', STOCK, '8'), position('b', simulated, '-3')]),
    specs: stressSpecs,
    unit: 'USD',
    basis: 'history' as const,
    by: 'position' as const,
    until: 20 * dayMs,
    rates: stressRates,
    paths: stressPairs(['CNY', 'USDT'], 'USD', fxPairs).paths,
    closes: new Map([
      [STOCK, bars((i) => 100 + i)],
      [simulated, bars((i) => (i === 20 ? 98 : 100))],
      ['USDCNY.SIM', bars((i) => (i === 20 ? 16 : 8))],
      ['USDTUSD.SIM', bars((i) => (i === 20 ? 0.5 : 1))],
    ]),
  }
}

it('历史组合按同步两端汇率折市值，合约按期末折算；负贡献与总损失在各维度准确相加，未来价格不进入样本', () => {
  const input = historicalBook()
  for (const by of ['position', 'account', 'asset'] as const) {
    const result = stressHistory({ ...input, by })
    expect(result.periods).toHaveLength(20)
    const report = result.report!
    // 前 19 段各赚 1，最后股票 119 → 60，空头赚 6，合计损失 53。
    expect(report.count).toBe(1)
    expect(report.loss).toBeCloseTo(53)
    expect(report.risk).toBeCloseTo(54 / Math.sqrt(20))
    expect(report.groups.map((g) => g.loss)).toEqual([59, -6])
    expect(report.groups[1].risk).toBeLessThan(0)
    expect(report.groups.reduce((n, g) => n + g.risk!, 0)).toBeCloseTo(report.risk)
  }
})

it('历史缺汇率时即使有现汇也不回填，仅显式恒汇率情景和同币子集仍可算；报价重复或收盘错时不给完整样本', () => {
  const input = historicalBook()
  input.closes.delete('USDCNY.SIM')
  expect(stressHistory(input).report).toBeNull()
  expect(stressHistory({ ...input, basis: 'fixed' }).report?.risk).toBeCloseTo(9.6 / Math.sqrt(20))
  const subset = stressHistory({ ...input, unit: 'CNY', basis: 'native' })
  expect(subset.count).toBe(1)
  expect(subset.report?.risk).toBe(0)
  const prices = bars(() => 8)
  input.closes.set('USDCNY.SIM', [...prices, prices[7]])
  const duplicate = stressHistory(input)
  expect(duplicate.periods).toHaveLength(18)
  expect(duplicate.report).toBeNull()
  input.closes.set(
    STOCK,
    prices.map((p) => ({ ...p, settleAt: p.settleAt + 1 })),
  )
  expect(stressHistory(input).periods).toHaveLength(0)
})

it('币本位逐段按倒数价折回基础币；跨币种只用真实可取的现货路径，不拿只读参考目录补历史', () => {
  const input = historicalBook()
  input.leaves = stressLeaves([position('a', INVERSE, '3')])
  input.closes.set(
    INVERSE,
    bars((i) => (i === 20 ? 80 : 100)),
  )
  input.closes.set(
    'BTCUSD.SIM',
    bars((i) => (i === 20 ? 80 : 100)),
  )
  input.paths = stressPairs(['BTC'], 'USD', fxPairs).paths
  expect(stressHistory(input).report?.loss).toBeCloseTo(60)
  const pairs = stressPairs(['BTC'], 'CNY', fxPairs)
  expect(stressHistory({ ...input, unit: 'CNY', paths: pairs.paths }).report?.loss).toBeCloseTo(60 * 16)
  expect(stressPairs(['BTC'], 'CNY', fxPairs, new Set(['USDCNY.SIM'])).paths).toHaveLength(0)
})
