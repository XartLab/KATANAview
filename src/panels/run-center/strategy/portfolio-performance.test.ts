// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AccountSnapshot, Cashflow } from '@katanaview/ledger'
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
