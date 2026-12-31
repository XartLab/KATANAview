// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import fc from 'fast-check'
import { calendarVolumes, marketCalendar } from './calendar-volumes'
import { expect, it } from 'vite-plus/test'
import {
  activityDuring,
  costConclusion,
  costReport,
  dailyCosts,
  dailyBreakdown,
  feeGap,
  statsOf,
  costTraceId,
  groupCosts,
  groupOrders,
  hourIn,
  type CostFill,
  type CostGroup,
  type CostStats,
  type Dimension,
} from './execution-cost'

const linear = { kind: 'linear', contractSize: '1', quote: 'USDT' } as const
let serial = 0
const fill = (over: Partial<CostFill> = {}): CostFill => ({
  key: `F${++serial}`,
  order: 'O1',
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'buy',
  time: Date.UTC(2026, 11, 1, 3),
  qty: '1',
  price: '100',
  fees: [],
  bench: { price: '100', basis: 'mid', time: 1_000, dataTime: 900 },
  spec: linear,
  ...over,
})

it('两笔买入基准 100：1 单位成在 100.10、3 单位成在 100.30，按基准名义金额加权是 +25 基点', () => {
  const report = costReport([fill({ price: '100.10', qty: '1' }), fill({ price: '100.30', qty: '3', order: 'O2' })])
  expect(report.sections).toHaveLength(1)
  expect(report.sections[0].stats).toMatchObject({ count: 2, notional: '400', slippage: '1', bps: '25' })
  expect(report).toMatchObject({ total: 2, usable: 2 })
})

it('再加一笔缺基准的买入，只说 2/3 笔能算，缺的那笔不进加权也不猜价', () => {
  const report = costReport([
    fill({ price: '100.10', qty: '1' }),
    fill({ price: '100.30', qty: '3', order: 'O2' }),
    fill({
      price: '150',
      qty: '9',
      order: 'O3',
      bench: null,
      fees: [{ kind: 'commission', amount: '0.2', currency: 'USDT' }],
    }),
  ])
  expect(report).toMatchObject({ total: 3, usable: 2, skipped: { no_benchmark: 1, no_spec: 0, inverse: 0 } })
  expect(report.sections[0].stats).toMatchObject({ count: 2, bps: '25' })
  expect(report.skippedFees).toEqual([{ kind: 'commission', amount: '0.2', currency: 'USDT' }])
})

it('卖出基准 100、成交 100.10 是 −10 基点（有利）', () => {
  const report = costReport([fill({ side: 'sell', price: '100.10' })])
  expect(report.sections[0].stats).toMatchObject({ slippage: '-0.1', bps: '-10' })
})

it('基准类型各自成组，不混算：中间价、最新价、标记价分开', () => {
  const bench = (basis: 'mid' | 'last' | 'mark', price = '100') => ({ price, basis, time: 1, dataTime: null })
  const report = costReport([
    fill({ price: '101', bench: bench('mid') }),
    fill({ price: '101', bench: bench('mid') }),
    fill({ price: '102', bench: bench('last') }),
    fill({ price: '99', bench: bench('mark') }),
  ])
  expect(report.sections.map((s) => [s.basis, s.stats.count, s.stats.bps])).toEqual([
    ['mid', 2, '100'],
    ['last', 1, '200'],
    ['mark', 1, '-100'],
  ])
})

it('没有合约规格不算金额也不用默认乘数；币本位合约不算金额，两种原因分开计', () => {
  const report = costReport([
    fill(),
    fill({ spec: null, price: '101' }),
    fill({ spec: { kind: 'inverse', contractSize: '100', quote: 'USD' }, price: '101' }),
  ])
  expect(report).toMatchObject({ total: 3, usable: 1, skipped: { no_benchmark: 0, no_spec: 1, inverse: 1 } })
})

it('手续费只和计价币相同的相加；异币分列；返佣抵扣；同一笔缺基准的费用另列', () => {
  const report = costReport([
    fill({
      price: '100.10',
      fees: [
        { kind: 'commission', amount: '0.04', currency: 'USDT' },
        { kind: 'commission', amount: '0.00001', currency: 'BTC' },
      ],
    }),
    fill({ price: '100', fees: [{ kind: 'commission', amount: '-0.01', currency: 'USDT' }] }),
  ])
  const { stats } = report.sections[0]
  expect(stats).toMatchObject({ slippage: '0.1', fee: '0.03', cost: '0.13' })
  expect(stats.otherFees).toEqual([{ kind: 'commission', amount: '0.00001', currency: 'BTC' }])
  expect(stats.costBps).toBe('6.5')
})

it('按可计费成交汇总，缺费、付异币费时整笔留在缺口，零费、返佣都计入', () => {
  const { rows } = costReport([
    fill({ price: '101', fees: null }),
    fill({ price: '102', fees: [{ kind: 'commission', amount: '0.0001', currency: 'BTC' }] }),
    fill({ price: '103', fees: [] }),
    fill({ price: '104', fees: [{ kind: 'commission', amount: '-0.25', currency: 'USDT' }] }),
  ]).sections[0]
  expect(rows.filter(feeGap).map((r) => r.fill.price)).toEqual(['101', '102'])
  expect(statsOf(rows.filter((r) => !feeGap(r)))).toMatchObject({ count: 2, fee: '-0.25', slippage: '7', cost: '6.75' })
})

it('同组两笔异币费用正负抵消也不能冒充完整损耗。明确零费可以排名', () => {
  const fees = (amount: string) => [{ kind: 'commission' as const, currency: 'BTC', amount }]
  const section = costReport([
    fill({ order: 'B', price: '102', fees: fees('0.001') }),
    fill({ order: 'B', price: '103', fees: fees('-0.001') }),
    fill({ order: 'A', price: '101', fees: fees('0') }),
  ]).sections[0]!
  const groups = groupCosts(section.rows, ['venue'], hourIn('UTC'))
  expect(section.stats).toMatchObject({ feesComplete: false, missingFees: 0, slippage: '6' })
  expect(costConclusion(section, groups)).toEqual({ kind: 'fees' })
  expect(groupOrders(groups[0]!).map((r) => [r.key, r.stats.feesComplete])).toEqual([
    ['A', true],
    ['B', false],
  ])
})

it('快照被截断时只含已知成交', () => {
  expect(costReport([fill()], { truncated: true }).truncated).toBe(true)
  expect(costReport([fill()]).truncated).toBe(false)
})

const dims: Dimension[] = ['venue', 'side', 'size', 'hour']

it('按场所、方向、订单大小、时段分组，订单大小按整张单的基准名义金额', () => {
  const big = { qty: '200', order: 'BIG' }
  const report = costReport([
    fill({ ...big, price: '100.1' }),
    fill({ order: 'S1', price: '100.1' }),
    fill({ order: 'S2', side: 'sell', instrument: 'ETHUSDT-PERP.BINANCE', time: Date.UTC(2026, 11, 1, 15) }),
  ])
  const groups = groupCosts(report.sections[0].rows, dims, hourIn('UTC'))
  const labels = groups.map((g) => Object.values(g.labels).join('|')).sort()
  expect(labels).toEqual(['BINANCE|sell|<1k|12-18', 'OKX|buy|10k-100k|00-06', 'OKX|buy|<1k|00-06'].sort())
  expect(
    groupCosts(report.sections[0].rows, ['venue'], hourIn('UTC'))
      .map((g) => g.labels.venue)
      .sort((a, b) => a!.localeCompare(b!)),
  ).toEqual(['BINANCE', 'OKX'])
})

it('最贵的排前面，样本够 5 笔的批次先排；结论只在够 5 笔时下', () => {
  const cheap = Array.from({ length: 5 }, () => fill({ price: '100.02' }))
  const dear = Array.from({ length: 5 }, () => fill({ side: 'sell', price: '99.5' }))
  const report = costReport([...cheap, ...dear, fill({ price: '100.01', order: 'T' })])
  const groups = groupCosts(report.sections[0].rows, ['side'], hourIn('UTC'))
  expect(groups.map((g) => [g.labels.side, g.stats.count])).toEqual([
    ['sell', 5],
    ['buy', 6],
  ])
  expect(costConclusion(report.sections[0], groups)).toMatchObject({
    kind: 'worst',
    group: { labels: { side: 'sell' } },
  })

  // 单笔再贵，不够 5 笔的批次也排在够数的后面，并标出样本少。
  const mixed = costReport([...cheap, fill({ instrument: 'X.BINANCE', price: '110', order: 'T' })])
  expect(groupCosts(mixed.sections[0].rows, ['venue'], hourIn('UTC')).map((g) => [g.labels.venue, g.enough])).toEqual([
    ['OKX', true],
    ['BINANCE', false],
  ])

  const few = costReport([fill({ price: '101' }), fill({ price: '102' })])
  expect(costConclusion(few.sections[0], groupCosts(few.sections[0].rows, ['side'], hourIn('UTC')))).toEqual({
    kind: 'few',
  })
  const nobody = costReport(Array.from({ length: 5 }, () => fill({ price: '99' })))
  expect(costConclusion(nobody.sections[0], groupCosts(nobody.sections[0].rows, ['side'], hourIn('UTC')))).toEqual({
    kind: 'none',
  })
})

it('一个订单点开：同批里按订单列出，同号不同合约分开', () => {
  const report = costReport([
    fill({ order: 'A', price: '101' }),
    fill({ order: 'A', price: '102', qty: '2' }),
    fill({ order: 'B', price: '101' }),
  ])
  const [group] = groupCosts(report.sections[0].rows, ['side'], hourIn('UTC'))
  const orders = groupOrders(group)
  expect(orders.map((o) => [o.key, o.rows.length])).toEqual([
    ['A', 2],
    ['B', 1],
  ])
})

const sum = (stats: CostStats[], key: 'notional' | 'slippage' | 'fee' | 'cost') =>
  stats.reduce((acc, s) => acc.plus(s[key]), dec('0')).toFixed()

it('随机：任意分法下，分组合计 = 全部合计，金额逐分相等', () => {
  const row = fc.record({
    order: fc.constantFrom('A', 'B', 'C', 'D'),
    side: fc.constantFrom('buy', 'sell'),
    instrument: fc.constantFrom('X.OKX', 'Y.OKX', 'Z.BINANCE'),
    hour: fc.integer({ min: 0, max: 23 }),
    price: fc.integer({ min: 9_000, max: 11_000 }).map((n) => (n / 100).toFixed(2)),
    qty: fc.integer({ min: 1, max: 5_000 }).map((n) => (n / 100).toFixed(2)),
    bench: fc.integer({ min: 9_500, max: 10_500 }).map((n) => (n / 100).toFixed(2)),
    basis: fc.constantFrom('mid', 'last'),
    fee: fc.integer({ min: -50, max: 500 }).map((n) => (n / 10_000).toFixed(4)),
    contract: fc.constantFrom('1', '0.01', '10'),
  })
  const subsets = fc.subarray(dims, { minLength: 0 })
  fc.assert(
    fc.property(fc.array(row, { minLength: 1, maxLength: 40 }), subsets, (rows, picked) => {
      const fills = rows.map((r) =>
        fill({
          order: r.order,
          side: r.side as 'buy' | 'sell',
          instrument: r.instrument,
          time: Date.UTC(2026, 11, 1, r.hour),
          price: r.price,
          qty: r.qty,
          bench: { price: r.bench, basis: r.basis as 'mid' | 'last', time: 1, dataTime: null },
          spec: { kind: 'linear', contractSize: r.contract, quote: 'USDT' },
          fees: [{ kind: 'commission', amount: r.fee, currency: 'USDT' }],
        }),
      )
      const report = costReport(fills)
      expect(report.usable).toBe(fills.length)
      for (const section of report.sections) {
        const groups: CostGroup[] = groupCosts(section.rows, picked, hourIn('UTC'))
        const stats = groups.map((g) => g.stats)
        for (const key of ['notional', 'slippage', 'fee', 'cost'] as const)
          expect(sum(stats, key)).toBe(dec(section.stats[key]).toFixed())
        expect(stats.reduce((n, s) => n + s.count, 0)).toBe(section.stats.count)
        const orderStats = groups.flatMap((g) => groupOrders(g).map((o) => o.stats))
        expect(sum(orderStats, 'cost')).toBe(dec(section.stats.cost).toFixed())
      }
      expect(report.sections.reduce((n, s) => n + s.stats.count, 0)).toBe(fills.length)
    }),
    { numRuns: 200 },
  )
})

it('事后查的成交价单列一种基准，不和中间价混算；当时的成交没存到的单独计数', () => {
  const after = { price: '100', basis: 'before_fill' as const, time: 1_000, dataTime: 400 }
  const report = costReport([
    fill({ price: '100.1', bench: after }),
    fill({ price: '100.1', bench: { price: '100', basis: 'mid', time: 1, dataTime: null } }),
    fill({ bench: null, benchMissing: 'not_stored' }),
    fill({ bench: null }),
  ])
  expect(report.sections.map((s) => s.basis).sort()).toEqual(['before_fill', 'mid'])
  expect(report.skipped).toMatchObject({ not_stored: 1, no_benchmark: 1 })
  expect(report).toMatchObject({ total: 4, usable: 2 })
})

it('一笔滑点都算不出时，手续费照样成组，可以按场所、方向、大小分', () => {
  const fees = (amount: string) => [{ kind: 'commission' as const, amount, currency: 'USDT' }]
  const report = costReport([
    fill({ bench: null, fees: fees('0.5'), side: 'sell', order: 'A', qty: '20' }),
    fill({ bench: null, fees: fees('0.1'), instrument: 'ETHUSDT-PERP.BINANCE', order: 'B' }),
    fill({ bench: null, fees: [{ kind: 'commission', amount: '0.001', currency: 'BTC' }], order: 'C' }),
  ])
  expect(report.sections).toEqual([])
  const [only] = report.feeSections
  expect(only).toMatchObject({ basis: 'none', currency: 'USDT' })
  expect(only.stats).toMatchObject({ count: 3, slippage: '0', fee: '0.6' })
  expect(only.stats.otherFees).toEqual([{ kind: 'commission', amount: '0.001', currency: 'BTC' }])
  const groups = groupCosts(only.rows, ['venue', 'side'], hourIn('UTC'))
  expect(groups.map((g) => g.stats.fee).sort()).toEqual(['0.1', '0.5', '0'].sort())
  expect(groups.reduce((n, g) => n + g.stats.count, 0)).toBe(3)
})

it('同一批次的委托只在每笔成交都能对应到同一台账委托时提供追踪', () => {
  const trace = (ledgerOrderId?: string) => {
    const section = costReport([fill({ ledgerOrderId: 'O-A' }), fill({ ledgerOrderId })]).sections[0]
    return costTraceId(groupOrders(section)[0])
  }
  expect(trace('O-A')).toBe('O-A')
  expect(trace('O-B')).toBeNull()
  expect(trace()).toBeNull()
})

it('跨策略按场所、品种和 UTC 时段核对金额，重号订单分开，分批成交不重复算单', () => {
  const start = Date.UTC(2026, 11, 1)
  const late = start + 6 * 3_600_000
  const stock = { kind: 'stock', quote: 'CNY', contractSize: '1' } as const
  const trade = (instrument: string, price: string, time: number) =>
    fill({ instrument, order: 'A', price, time, spec: stock })
  const { rows, period } = dailyCosts(
    new Map([
      [
        'long',
        [
          trade('605990.XSHG', '102', start),
          trade('605990.XSHG', '103', start + 100),
          fill({ time: start, price: '104' }),
        ],
      ],
      [
        'fast',
        [
          trade('605990.XSHG', '99', late),
          { ...trade('309790.XSHE', '102', late), order: 'B' },
          fill({ time: late, bench: null }),
        ],
      ],
    ]),
    late,
  )
  const groups = dailyBreakdown(rows, period, 'venue')
  expect(groups.map((g) => [g.currency, g.basis, g.value, g.stats.count, g.stats.orders, g.stats.cost])).toEqual([
    ['CNY', 'mid', 'XSHG', 3, 2, '4'],
    ['CNY', 'mid', 'XSHE', 1, 1, '2'],
    ['USDT', 'mid', 'OKX', 1, 1, '4'],
    ['USDT', 'none', 'OKX', 1, 1, '0'],
  ])
  const symbol = dailyBreakdown(rows, period, 'instrument').find((g) => g.value === '605990.XSHG')!
  expect(symbol.members.map((m) => [m.instance, m.section.stats.cost])).toEqual([
    ['long', '5'],
    ['fast', '-1'],
  ])
  const hours = dailyBreakdown(rows, period, 'hour').filter((g) => g.currency === 'CNY')
  expect(hours.map((g) => [g.value, g.range, g.stats.count, g.stats.cost])).toEqual([
    ['00-06', [start, late], 2, '5'],
    ['06-12', [late, late + 1], 2, '1'],
  ])
})

it('按同一 UTC 日比较各策略的损耗，隔离同号订单、不同基准和没有基准的手续费', () => {
  const day = Date.UTC(2026, 11, 1)
  const now = day + 60_000
  const first = fill({ time: day, price: '101' })
  const second = fill({ time: now, price: '105' })
  const reference = { price: '99', time: day, basis: 'before_fill', dataTime: day - 1 } as const
  const groups = dailyCosts(
    new Map([
      [
        'A',
        [
          first,
          fill({ time: day - 1 }),
          fill({ time: null }),
          fill({ time: now + 1 }),
          fill({ time: now, bench: reference }),
        ],
      ],
      [
        'B',
        [
          second,
          fill({
            time: now,
            bench: null,
            fees: [{ kind: 'commission', amount: '5', currency: 'CNY' }],
            spec: { kind: 'stock', contractSize: '1', quote: 'CNY' },
          }),
        ],
      ],
    ]),
    now,
  )
  expect(groups.days).toEqual([day - 86_400_000])
  const yesterday = dailyCosts(new Map([['A', [fill({ time: day - 1 }), first, fill({ time: null })]]]), now, day - 1)
  expect(yesterday.rows[0].section.stats.count).toBe(1)
  expect(dailyBreakdown(yesterday.rows, yesterday.period, 'hour')[0].range).toEqual([day - 21_600_000, day])
  expect(groups.period).toEqual([day, now + 1])
  expect(groups.untimed).toBe(1)
  expect(
    groups.rows.map(({ instance, section: s }) => [instance, s.currency, s.basis, s.stats.count, s.stats.cost]),
  ).toEqual([
    ['B', 'CNY', 'none', 1, '5'],
    ['A', 'USDT', 'before_fill', 1, '1'],
    ['B', 'USDT', 'mid', 1, '5'],
    ['A', 'USDT', 'mid', 1, '1'],
  ])
})

it('一笔费用未回报时仍算滑点，不能用已知小计评出最贵批次；明确零费可以', () => {
  const zero = [{ kind: 'commission' as const, currency: 'USDT', amount: '0' }]
  const reported = Array.from({ length: 5 }, () => fill({ price: '100.2', fees: zero }))
  const report = costReport([...reported, fill({ instrument: 'B.SIM', price: '101', fees: null })])
  const section = report.sections[0]
  expect(section.stats).toMatchObject({ missingFees: 1, slippage: '2', costBps: null })
  const groups = groupCosts(section.rows, ['venue'], hourIn('UTC'))
  expect(costConclusion(section, groups)).toEqual({ kind: 'fees' })
  expect(groups[0].stats).toMatchObject({ missingFees: 0, costBps: '20' })
  expect(costConclusion(groups[0], groups.slice(0, 1)).kind).toBe('worst')
  const skipped = costReport([fill({ bench: null, fees: null })])
  expect(skipped.feeSections[0].stats).toMatchObject({ missingFees: 1, costBps: null })
})

it('同一实例的不同执行算法、未报算法的父子单、普通未知单各算各的', () => {
  const when = fill().time!
  const all = [
    fill({ method: 'twap', price: '101' }),
    fill({ method: 'twap', price: '102' }),
    fill({ method: 'pullback', order: 'P', price: '99' }),
    fill({ order: 'S', method: 'split' }),
    fill({ order: 'X' }),
  ]
  const { period, rows } = dailyCosts(new Map([['alpha', all]]), when)
  const groups = dailyBreakdown(rows, period, 'method')
  expect(groups.map((g) => [g.value, g.stats.slippage, g.stats.count, g.stats.orders])).toEqual([
    ['twap', '3', 2, 1],
    ['split', '0', 1, 1],
    ['unknown', '0', 1, 1],
    ['pullback', '-1', 1, 1],
  ])
})

it('场所月表按品种、时区和名义金额重算，缺回报不得补零，费用不齐保留笔数', () => {
  const trades = [
    fill({ time: Date.parse('2026-12-31T15:59:59Z'), price: '100.10' }),
    fill({ time: Date.parse('2026-12-31T16:00:00Z'), price: '100.10' }),
    fill({ time: Date.parse('2027-01-02T03:00:00Z'), price: '100.30', qty: '3' }),
    fill({
      instrument: 'BTCUSDT-PERP.BINANCE',
      price: '100.50',
      fees: [{ kind: 'commission', currency: 'CNY', amount: '1' }],
    }),
    fill({ instrument: 'ETHUSDT-PERP.OKX', time: null }),
  ]
  const { dates: months, series } = marketCalendar(costReport(trades).sections[0].rows, 'Asia/Shanghai', 'month')
  expect(months).toEqual(['2027-01', '2026-12'])
  expect(series).toHaveLength(2)
  const ok = series.find((r) => r.venue === 'OKX')!.cells
  expect(ok.get('2027-01')).toMatchObject({ cost: '25', fills: 2, start: trades[1].time })
  expect(ok.get('2026-12')).toMatchObject({ cost: '10', fills: 1, end: trades[1].time })
  const bin = series.find((r) => r.venue === 'BINANCE')!.cells
  expect(bin.get('2026-12')).toMatchObject({ cost: null, fills: 1 })
  expect(bin.has('2027-01')).toBe(false)
})

it('观测时段只联查采样品种的成交，按半开区间排除右边界，基准丢失和缺费分别处理', () => {
  const activity = activityDuring(
    [
      fill({ price: '101', time: 10 }),
      fill({ time: 12, fees: null }),
      fill({ time: 20 }),
      fill({ instrument: 'BTCUSDT-PERP.BINANCE', time: 15 }),
      fill({ bench: null, time: 11 }),
      fill({ time: null }),
    ],
    'BTCUSDT-PERP.OKX',
    10,
    20,
  )
  expect(activity).toHaveLength(2)
  expect(activity[0].stats).toMatchObject({ count: 2, slippage: '1', feesComplete: false })
  expect(activity[1]).toMatchObject({ basis: 'none', stats: { count: 1 } })
})
it('场所日表独立核算手续费、滑点及成交额，缺费不影响成交价与基准的比较', () => {
  const trades = [
    fill({
      time: Date.UTC(2027, 0, 1, 15),
      price: '100.10',
      qty: '2',
      fees: [{ kind: 'commission', currency: 'USDT', amount: '0.3' }],
    }),
    fill({ time: Date.UTC(2027, 0, 1, 16), price: '100.40', fees: null }),
  ]
  const data = marketCalendar(costReport(trades).sections[0].rows, 'Asia/Shanghai', 'day')
  expect(data.dates).toEqual(['2027-01-02', '2027-01-01'])
  const days = data.series[0].cells
  expect(days.get('2027-01-01')).toMatchObject({ amount: '200.2', fee: '0.3', cost: '25', slippage: '10' })
  expect(days.get('2027-01-02')).toMatchObject({ amount: '100.4', fee: null, cost: null, slippage: '40' })
})

it('日/月趋势用显示时区，跨年环比只取紧邻一段，缺基准和异币费用不报全成本', () => {
  const trades = [
    fill({ time: Date.parse('2026-12-31T15:59:59Z'), price: '100.10' }),
    fill({ time: Date.parse('2026-12-31T16:00:00Z'), price: '100.30' }),
    fill({ time: Date.parse('2027-02-04T01:00Z'), fees: [{ kind: 'commission', currency: 'CNY', amount: '1' }] }),
    fill({ time: Date.parse('2027-04-01T05:00Z') }),
    fill({ time: null }),
  ]
  const rows = costReport(trades).sections[0].rows
  const months = calendarVolumes(rows, 'month', 'Asia/Shanghai', ['OKX'], '')
  expect(months.map((b) => b.key)).toEqual(['2026-12', '2027-01', '2027-02', '2027-04'])
  expect(months[0].end).toBe(months[1].start)
  expect(months[1].costChange).toBe('20.00')
  expect(months[2].cost).toBeNull()
  expect(months[3].volumeChange).toBeNull()
  const fees = costReport([fill({ bench: null })]).feeSections[0]
  expect(calendarVolumes(fees.rows, 'day', 'utc', ['OKX'], '')[0].cost).toBeNull()
})

it('随机成交在日、月和每个交易所分桶后恰好算一次，换夏令时不按 24 小时生切', () => {
  const zone = 'America/New_York'
  const dst = costReport([fill({ time: Date.parse('2026-03-08T14:00Z') })]).sections[0]
  const [day] = calendarVolumes(dst.rows, 'day', zone, ['OKX'], '')
  expect(day.end - day.start).toBe(23 * 3600_000)
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 365 * 86400 }), { minLength: 1, maxLength: 40 }), (seconds) => {
      const rows = costReport(
        seconds.map((s, i) =>
          fill({ instrument: i % 2 ? 'B.BINANCE' : 'A.OKX', time: Date.UTC(2026, 0, 1) + s * 1000 }),
        ),
      ).sections[0].rows
      for (const step of ['day', 'month'] as const) {
        const bins = calendarVolumes(rows, step, zone, ['OKX', 'BINANCE'], '')
        expect(bins.reduce((sum, b) => sum + b.fills, 0)).toBe(rows.length)
        for (const bin of bins) {
          expect(bin.segments.reduce((sum, s) => sum + s.value, 0)).toBe(bin.count)
          expect(rows.filter((r) => r.fill.time! >= bin.start && r.fill.time! < bin.end)).toHaveLength(bin.fills)
        }
      }
    }),
  )
})
