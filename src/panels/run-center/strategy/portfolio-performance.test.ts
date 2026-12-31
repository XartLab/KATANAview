// SPDX-License-Identifier: AGPL-3.0-only
import { bookedPeriods, performancePeriods, strategyHistory, strategyCorrelations } from './portfolio-history'
import { describe, expect, it } from 'vite-plus/test'
import { ambiguousPairing, reconstructedPeriods } from './portfolio-reconstruction'
import { buildDailyNav, type AccountSnapshot, type Cashflow } from '@katanaview/ledger'
import { contributionGroups, pairedPerformance, periodAttribution, type AccountHistory } from './portfolio-performance'

const DAY = 86400000
const meta = { accountId: 'a', batchId: 'b', origin: 'ui' as const, deletedAt: null, rev: 0 }
function snapshot(time: number, equity: string, unrealized = '0'): AccountSnapshot {
  return {
    ...meta,
    id: 's' + time,
    time,
    equity,
    wallet: null,
    unrealized,
    currency: 'CNY',
    source: 'exchange',
    reason: 'day_roll',
  }
}
function flow(time: number, amount: string, kind: Cashflow['kind'] = 'deposit'): Cashflow {
  return { ...meta, id: 'c' + time, time, kind, currency: 'CNY', amount, instrument: null, note: '' }
}
function ledger(): Parameters<typeof periodAttribution>[0] {
  const close = {
    accountId: 'a',
    openId: 'a1',
    closeId: 'a2',
    closeTime: 15,
    instrument: '689990.XSHG',
    estimated: false,
    pnlCurrency: 'CNY',
  }
  return {
    snapshots: [
      snapshot(20, '1660', '20'),
      snapshot(10, '1000'),
      snapshot(40, '5555'),
      { ...snapshot(18, '0'), accountId: 'b' },
    ],
    cashflows: [
      flow(10, '900'),
      flow(11, '500'),
      flow(20, '-5', 'funding'),
      { ...flow(13, '35'), accountId: 'b' },
      flow(25, '900'),
    ],
    journal: [
      { ...close, pnl: '100' },
      { ...close, closeId: 'b1', pnl: '50' },
    ],
    trades: [10, 15, 22].map((time) => ({
      ...meta,
      id: time === 15 ? 'a2' : 'a1',
      instrument: close.instrument,
      time,
      kind: 'fill',
      fees: [{ kind: 'tax', currency: 'CNY', amount: '10' }],
    })),
    owner: (id) => ({ kind: 'strategy', name: id[0] }),
  }
}
describe('区间归因', () => {
  it('只对首末快照之间的净变动归因，跨策略平仓、差额与开仓费不硬摊', () => {
    const result = periodAttribution(ledger(), 'a', 0, 30)
    expect([
      result.from,
      result.to,
      result.change?.toString(),
      result.pnl?.toString(),
      result.residual?.toString(),
    ]).toEqual([10, 20, '660', '160', '5'])
    expect(result.sections).toHaveLength(1)
    const [section] = result.sections
    expect(section).toMatchObject({
      unit: 'CNY',
      external: '500',
      gross: '150',
      fees: '-10',
      trading: '140',
      other: '-5',
    })
    const totals = (dim: string) => Object.fromEntries(contributionGroups(section.rows, dim).map((g) => [g.key, g.net]))
    expect(totals('strategy')).toEqual({ 'strategy:a': '90', unknown: '45' })
    expect(totals('instrument')).toEqual({ '689990.XSHG': '140', '': '-5' })
    expect(totals('item')).toEqual({ close: '150', 'fee:tax': '-10', funding: '-5' })
  })
  it('异币出入金不合计，缺快照仍能查看收支，缺成本不填零', () => {
    const data = ledger()
    data.cashflows.push({ ...flow(16, '42'), currency: 'USDT' })
    const foreign = periodAttribution(data, 'a', 0, 30)
    expect(foreign).toMatchObject({ foreign: true, pnl: null, residual: null, performance: { twr: null } })
    expect(foreign.sections).toHaveLength(2)
    data.snapshots = []
    data.journal[0].pnl = null
    data.journal[1].estimated = true
    const unbounded = periodAttribution(data, 'a', 10, 20)
    expect(unbounded).toMatchObject({ bounded: false, estimates: 1, pnl: null, residual: null })
    expect(unbounded.sections[0]).toMatchObject({ trading: null, fees: '-20', external: '1400' })
  })
  it('同步日收益只对齐真实快照，扣入金，样本不足和常数收益不编相关性', () => {
    const history = (values: string[], offset = 0): AccountHistory => ({
      cashflows: [],
      snapshots: values.map((v, i) => snapshot(i * DAY + offset, v)),
    })
    const a = history(['100', '210', '189'])
    a.cashflows.push(flow(DAY, '100'))
    const vs = (b: AccountHistory) => pairedPerformance(a, b, 0, 3 * DAY, 'CNY')
    const flat = vs(history(['100', '100', '100']))
    expect(flat.pairs.map((x) => x.active)).toEqual([0.1, -0.1])
    expect(flat.trackingError).toBeCloseTo(Math.sqrt(0.02))
    expect(flat.correlation).toBeNull()
    expect(vs(history(['100', '110', '99'])).correlation).toBeCloseTo(1)
    expect(vs(history(['100', '110']))).toMatchObject({ unmatched: 1, trackingError: null })
    expect(vs(history(['100', '100', '100'], 1))).toMatchObject({ pairs: [], unmatched: 4, trackingError: null })
    const gap = history(['100', '100', '110'])
    gap.snapshots.splice(1, 1)
    expect(vs(gap).pairs).toEqual([])
  })
})

describe('收益分期与策略贡献', () => {
  it('按真实日末分段，修订只用最后一份，净变动去出入金后与贡献、浮盈、差额核平', () => {
    const data = ledger()
    data.snapshots = [
      snapshot(10, '1000'),
      snapshot(15, '1600'),
      snapshot(20, '1234', '10'),
      { ...snapshot(20, '1660', '20'), rev: 1 },
    ]
    const periods = performancePeriods(data, 'a', 0, 30, (t) => (t === 10 ? 'before' : String(t)))
    expect(periods.map((p) => [p.from, p.to, p.external, p.booked, p.pnl?.toString()])).toEqual([
      [10, 15, '500', '140', '100'],
      [15, 20, '0', '-5', '60'],
    ])
    for (const p of periods) expect(p.residual!.plus(p.floating!).plus(p.booked!).eq(p.pnl!)).toBe(true)
    const month = performancePeriods(data, 'a', 0, 30, () => 'month')
    expect(month).toHaveLength(1)
    expect(month[0].strategies.get('a')).toBe('90')
    expect(month[0].pnl?.toString()).toBe('160')
    const curve = strategyHistory(periods, 'a', 900)
    expect(curve.map((p) => p.total?.toString())).toEqual(['990', '990'])
    expect(curve.map((p) => p.rate?.toString())).toEqual(['0.1', '0'])
    expect(strategyHistory(periods, 'a', 0).every((r) => r.rate === null)).toBe(true)
  })
  it('有估算平仓或跨币种时暂停拼接，未上报的估值日不补点', () => {
    const data = ledger()
    data.journal[0].estimated = true
    const periods = performancePeriods(data, 'a', 0, 30, () => 'month')
    expect(strategyHistory(periods, 'a', 123)[0].total).toBeNull()
    data.cashflows.push({ ...flow(16, '13'), currency: 'HKD' })
    data.journal[0].estimated = false
    const mixed = performancePeriods(data, 'a', 0, 30, () => 'month')
    expect(strategyHistory(mixed, 'a', 123)[0].total).toBeNull()
    expect(mixed[0].pnl).toBeNull()
    expect(performancePeriods(data, 'a', 2, 12, () => 'month')).toEqual([])
  })
  it('同刻策略日贡献才能配对，断档跨日不充当 1 天', () => {
    const data = ledger()
    data.snapshots = [0, 1, 2, 3, 5].map((day) => snapshot(day * DAY, '100'))
    data.cashflows = []
    data.trades = []
    const entry = data.journal[0]
    data.journal = [1, 2, 3, 5].flatMap((day) =>
      ['a', 'b'].map((name) => ({
        ...entry,
        closeTime: day * DAY,
        openId: name + '1',
        closeId: name + '2',
        pnl: String(day * (name === 'a' ? 1 : -2)),
      })),
    )
    const periods = performancePeriods(data, 'a', 0, 5 * DAY, (t) => String(t / DAY))
    const { count, pairs } = strategyCorrelations(periods, 2)
    expect(count).toBe(3)
    expect(pairs[0].overall).toBeCloseTo(-1)
    expect(pairs[0].curves.map((p) => [p.from, p.time])).toEqual([
      [0, 2 * DAY],
      [DAY, 3 * DAY],
    ])
    expect(strategyCorrelations(periods, 5).pairs[0].last).toBeNull()
  })
  it('用真正配对的日收益做单因子回归，基准无波动不报敏感度', () => {
    const history = (values: string[]) => ({ cashflows: [], snapshots: values.map((v, i) => snapshot(i * DAY, v)) })
    const account = history(['100', '120', '96'])
    const result = pairedPerformance(account, history(['100', '110', '99']), 0, 2 * DAY, 'CNY')
    expect(result.beta).toBeCloseTo(2)
    expect(result.alpha).toBeCloseTo(0)
    expect(result.residual).toBeCloseTo(0)
    expect(pairedPerformance(account, history(['100', '100', '100']), 0, 2 * DAY, 'CNY').beta).toBeNull()
  })
})

it('没有权益快照时按收支时间和原币分期，不把出入金或其他币种算入当期贡献', () => {
  const data = ledger()
  data.snapshots = []
  data.cashflows.push({ ...flow(16, '5', 'interest'), currency: 'USD' })
  const rows = bookedPeriods(data, 'a', 10, 20, (t) => (t < 15 ? 'A' : 'B'))
  expect(rows.map((r) => [r.name, r.currency, r.external, r.booked, r.from, r.to])).toEqual([
    ['A', 'CNY', '1400', '-10', 10, 11],
    ['B', 'CNY', '0', '135', 15, 20],
    ['B', 'USD', '0', '5', 15, 20],
  ])
  expect(rows[1].byStrategy).toEqual(['a'])
})

describe('收盘重建', () => {
  const reprice = () =>
    buildDailyNav({
      start: 0,
      asOf: 20,
      initialCash: null,
      benchmark: null,
      currency: 'CNY',
      instruments: [
        {
          instrument: '600519.XSHG',
          spec: { kind: 'stock', base: '600519', quote: 'CNY', tickSize: '0.01', contractSize: '1', allowShort: false },
          fills: [
            {
              id: 'a1',
              kind: 'fill',
              side: 'buy',
              price: '10',
              qty: '100',
              time: 5,
              seq: 1,
              fees: [{ kind: 'commission', amount: '2', currency: 'CNY' }],
            },
            {
              id: 'a2',
              kind: 'fill',
              side: 'sell',
              price: '13',
              qty: '100',
              time: 19,
              seq: 2,
              fees: [{ kind: 'commission', amount: '3', currency: 'CNY' }],
            },
          ],
          closes: [
            { day: '2026-12-30', settleAt: 10, close: '11' },
            { day: '2026-12-31', settleAt: 20, close: '13' },
          ],
        },
      ],
    })
  it('只使用已收盘日价，分账持仓浮盈、平仓、手续费、股息和外部流入', () => {
    const flows = [flow(1, '500'), flow(15, '10', 'dividend')]
    const [day1, day2] = reconstructedPeriods(reprice(), flows, 'CNY', 0, 0)
    expect(day1.deposits?.toFixed()).toBe('500')
    expect(day1.profit?.toFixed()).toBe('98')
    expect(
      [day2.realized, day2.floating, day2.fees, day2.adjustments, day2.profit, day2.total].map((v) => v?.toFixed()),
    ).toEqual(['300', '-100', '-3', '10', '207', '305'])
    expect(reconstructedPeriods(reprice(), flows, 'CNY', 0, 11)[0].total?.toFixed()).toBe('207')
  })
  it('缺当日收盘和异币收支不接入累计损益', () => {
    const series = reprice()
    series.points[0].stale = ['600519.XSHG']
    expect(reconstructedPeriods(series, [], 'CNY', 0, 0).every((p) => p.total === null)).toBe(true)
    const flows = [{ ...flow(15, '5', 'interest'), currency: 'HKD' }]
    expect(reconstructedPeriods(reprice(), flows, 'CNY', 0, 0)[1].profit).toBeNull()
  })
  it('共享账户跨策略平仓时不将平仓方单独重建成空仓', () => {
    const input = ledger()
    expect(ambiguousPairing(input, 'a', 14)).toBe(false)
    expect(ambiguousPairing(input, 'a', 20)).toBe(true)
    expect(ambiguousPairing(input, 'b', 20)).toBe(true)
    expect(ambiguousPairing(input, 'c', 20)).toBe(false)
  })
})
