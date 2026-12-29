// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { auctionRequest, estimateAuction, sellMoment } from './auction-ticket'

// 下单面板的集合竞价单估算（#3044）：按金额折股数、费用逐项、资金与一手的拦截，跟网关同一份算法（台账包 paper-fees.ts）。
const RATES = {
  commissionRate: '0.00025',
  commissionMin: '5',
  stampRate: '0.0005',
  transferRate: '0.00001',
  slippageBps: '5',
}
const base = {
  side: 'buy' as const,
  mode: 'qty' as const,
  text: '1000',
  ref: dec('10'),
  rates: RATES,
  lot: { min: 100, step: 100 },
  tick: dec('0.01'),
  available: dec('100000'),
  held: dec('0'),
  sellable: dec('0'),
}

describe('可卖数按哪一刻算', () => {
  it('次日开盘按开盘那一刻，收盘与即时按现在；查不到开盘时刻是 null，不拿现在顶替', () => {
    expect(sellMoment('at_open', 1, { at: 9 })).toBe(9)
    expect(sellMoment('at_close', 1, { at: 9 })).toBe(1)
    expect(sellMoment('now', 1, null)).toBe(1)
    expect(sellMoment('at_open', 1, null)).toBeNull()
  })
})

describe('集合竞价单的估算', () => {
  it('按数量：参考价加滑点按价位取整，佣金含每笔最低，过户费另算', () => {
    const estimate = estimateAuction(base)
    expect(estimate.issue).toBeNull()
    // 10 × 1.0005 = 10.005 → 10.01
    expect(estimate.price.toFixed()).toBe('10.01')
    expect(estimate.notional.toFixed()).toBe('10010')
    expect(estimate.fees.commission.toFixed()).toBe('5')
    expect(estimate.fees.exchange.toFixed()).toBe('0.1001')
    expect(estimate.fees.tax.toFixed()).toBe('0')
    expect(estimate.total.toFixed()).toBe('10015.1001')
  })

  it('数量、金额大到离谱：照常给出不能下的原因，不抛异常', () => {
    for (const text of ['9007199254740992', '1e30', '90071992547409920'])
      for (const mode of ['qty', 'amount'] as const)
        expect(estimateAuction({ ...base, mode, text, available: dec('10000') }).issue).not.toBeNull()
  })

  it('按金额：金额 ÷ 参考价，向下取整到一手；不够一手写一手要多少', () => {
    expect(estimateAuction({ ...base, mode: 'amount', text: '12,345' }).qty?.toFixed()).toBe('1200')
    const small = estimateAuction({ ...base, mode: 'amount', text: '900' })
    expect(small.qty).toBeNull()
    expect(small.issue).toEqual({ kind: 'tooSmall', lotCost: dec('1000') })
  })

  it('按金额折股时从起始数量开始算步长', () => {
    const lot = { min: 150, step: 100 }
    expect(estimateAuction({ ...base, lot, mode: 'amount', text: '2499' }).qty?.toFixed()).toBe('150')
    expect(estimateAuction({ ...base, lot, mode: 'amount', text: '2500' }).qty?.toFixed()).toBe('250')
  })

  it('拦下不是一手整数倍的、钱不够的、卖超持仓的；卖出余额不足一手可以一次卖完', () => {
    const odd = estimateAuction({ ...base, side: 'sell', held: dec('350'), sellable: dec('350'), text: '150' })
    expect(odd.issue).toBeNull()
    expect(odd.qty?.toFixed()).toBe('150')
    expect(estimateAuction({ ...base, text: '150' }).issue).toEqual({ kind: 'lot', min: 100, step: 100 })
    expect(estimateAuction({ ...base, text: 'abc' }).issue).toEqual({ kind: 'number' })
    expect(estimateAuction({ ...base, text: '' }).issue).toEqual({ kind: 'empty' })
    expect(estimateAuction({ ...base, text: '10000' }).issue?.kind).toBe('cash')
    expect(estimateAuction({ ...base, side: 'sell', text: '300', held: dec('200') }).issue).toEqual({
      kind: 'held',
      held: dec('200'),
    })
    expect(
      estimateAuction({ ...base, side: 'sell', text: '50', held: dec('50'), sellable: dec('50') }).issue,
    ).toBeNull()
  })

  it('持仓够、能卖的不够：按能卖的拦（今天买的、挂单占的）', () => {
    const sell = { ...base, side: 'sell' as const, held: dec('300'), sellable: dec('100') }
    expect(estimateAuction({ ...sell, text: '200' }).issue).toEqual({ kind: 'sellable', sellable: dec('100') })
    expect(estimateAuction({ ...sell, text: '100' }).issue).toBeNull()
  })

  it('卖出：印花税只在卖出收，到手 = 成交额 − 费用', () => {
    const estimate = estimateAuction({ ...base, side: 'sell', held: dec('1000') })
    // 10 × 0.9995 = 9.995 → 10.00（ROUND_HALF_UP，同 TSP 的 tick_price）
    expect(estimate.price.toFixed()).toBe('10')
    expect(estimate.fees.tax.toFixed()).toBe('5')
    expect(estimate.total.toFixed()).toBe('9989.9')
  })

  it('请求是市价单，带有效期', () => {
    expect(auctionRequest('a1', '600000.XSHG', 'buy', dec('1200'), 'at_open')).toEqual({
      account: 'a1',
      instrument: '600000.XSHG',
      side: 'buy',
      type: 'market',
      qty: '1200',
      tif: 'at_open',
    })
  })
})
