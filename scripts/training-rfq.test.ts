// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { RfqRequest } from '../packages/service/src/dev/rfq/model.ts'
import { comparison, matchingRequests, quantity } from '../training/rfq/comparison.ts'

const request: RfqRequest = {
  id: 'DEMO',
  side: 'buy',
  symbol: 'BTC/USD',
  qty: 2,
  providers: ['A', 'B', 'C'],
  status: 'open',
  createdAt: 0,
  ttlMs: 90000,
  quotes: [
    { id: 'A1', provider: 'A', version: 1, bid: 99, ask: 100, qty: 5, expiresAt: 90000 },
    { id: 'B1', provider: 'B', version: 1, bid: 98, ask: 101, qty: 5, expiresAt: 90000 },
    { id: 'C1', provider: 'C', version: 1, bid: 100, ask: 100, qty: 1, expiresAt: 90000, reason: '数量不足' },
    { id: 'A2', provider: 'A', version: 2, bid: 99, ask: 102, qty: 5, expiresAt: 90000 },
  ],
}

describe('现货多方询价的可见版本与择优', () => {
  it('按方向比同一批可成交的最新报价，保留历史版本', () => {
    const { rows, bid, ask } = comparison(request)
    expect(rows.map((row) => row.id)).toEqual(['A2', 'B1', 'C1'])
    expect(bid).toBe(99)
    expect(ask).toBe(101)
    expect(request.quotes).toHaveLength(4)
  })
  it('不可比时不拿旧值或零填空', () => {
    const result = comparison({ ...request, quotes: request.quotes.map((q) => ({ ...q, reason: '已过期' })) })
    expect(result.bid).toBeUndefined()
    expect(result.ask).toBeUndefined()
  })
  it('不静默改变询价数量或将极小值显示为零', () => {
    expect(quantity('0.00000001')).toBe(1e-8)
    for (const invalid of ['0', '1.000000001', '', '-1', '1e5', '0x1', '0.00', '100.00000001'])
      expect(quantity(invalid)).toBeNull()
  })

  it('沿用工作台搜索，能以交易对、状态、委托号和成交号回查，排序留给 DataTable', () => {
    const filled: RfqRequest = {
      ...request,
      id: 'RFQ-0002',
      symbol: 'ETH/USD',
      status: 'filled',
      fill: {
        id: 'fill-123',
        order: 'order-01',
        provider: 'A',
        price: 102,
        qty: 2,
        quote: 'A2',
        settlement: 'pending',
        at: 1,
      },
    }
    const rows = [request, filled]
    const matches = (query: string) =>
      matchingRequests(rows, query, (r) => (r.status === 'filled' ? '已成交' : '报价中'))
    for (const key of ['ETH/USD', 'rfq-0002', 'fill-123', 'order-01', '已成交']) expect(matches(key)).toEqual([filled])
    expect(matches('USD')).toEqual(rows)
    expect(matches('   ')).toBe(rows)
    expect(matches('never-matches')).toEqual([])
  })
})
