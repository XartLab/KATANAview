// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { paperFreeCash } from '../ledger-tables/paper-cash'
import { auctionRequest, estimateAuction } from './auction-ticket'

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
}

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

  it('按金额：金额 ÷ 参考价，向下取整到一手；不够一手写一手要多少', () => {
    expect(estimateAuction({ ...base, mode: 'amount', text: '12,345' }).qty?.toFixed()).toBe('1200')
    const small = estimateAuction({ ...base, mode: 'amount', text: '900' })
    expect(small.qty).toBeNull()
    expect(small.issue).toEqual({ kind: 'tooSmall', lotCost: dec('1000') })
  })

  it('拦下不是一手整数倍的、钱不够的、卖超持仓的；卖出余额不足一手可以一次卖完', () => {
    expect(estimateAuction({ ...base, text: '150' }).issue).toEqual({ kind: 'lot', min: 100, step: 100 })
    expect(estimateAuction({ ...base, text: 'abc' }).issue).toEqual({ kind: 'number' })
    expect(estimateAuction({ ...base, text: '' }).issue).toEqual({ kind: 'empty' })
    expect(estimateAuction({ ...base, text: '10000' }).issue?.kind).toBe('cash')
    expect(estimateAuction({ ...base, side: 'sell', text: '300', held: dec('200') }).issue).toEqual({
      kind: 'held',
      held: dec('200'),
    })
    expect(estimateAuction({ ...base, side: 'sell', text: '50', held: dec('50') }).issue).toBeNull()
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

  it('可用资金 = 余额 − 持仓成本 − 挂着的买单（限价按限价，市价按最新价）', () => {
    const free = paperFreeCash(
      '100000',
      [{ qty: '1000', avgPrice: '10' }],
      [
        { qty: '500', filledQty: '0', price: '9', instrument: 'A' },
        { qty: '200', filledQty: '100', price: null, instrument: 'B' },
      ],
      (ref) => (ref === 'B' ? '20' : null),
    )
    expect(free?.toFixed()).toBe(String(100000 - 10000 - 4500 - 2000))
    expect(paperFreeCash(null, [], [], () => null)).toBeNull()
  })
})
