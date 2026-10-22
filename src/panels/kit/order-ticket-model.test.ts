// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { defaultQtyFor } from '../../execution/replay-port'
import { describeRequest, ticketRequest, type TicketDraft } from './order-ticket-model'

const draft = (patch: Partial<TicketDraft> = {}): TicketDraft => ({
  side: 'buy',
  type: 'market',
  qty: '1',
  price: '',
  stopPrice: '',
  takeProfit: '',
  stopLoss: '',
  ...patch,
})

describe('下单面板：表单变请求', () => {
  it('市价单不带价格；空的止盈止损不带；价格框里残留的价格不会混进市价单', () => {
    expect(ticketRequest('a', 'X', draft({ price: '99', stopPrice: '98' }))).toEqual({
      account: 'a',
      instrument: 'X',
      side: 'buy',
      type: 'market',
      qty: '1',
    })
  })
  it('限价要限价、止损要触发价、止损限价两个都要；缺了给人话', () => {
    expect(ticketRequest('a', 'X', draft({ type: 'limit' }))).toBe('填限价')
    expect(ticketRequest('a', 'X', draft({ type: 'stop' }))).toBe('填触发价')
    expect(ticketRequest('a', 'X', draft({ type: 'stop_limit', price: '10' }))).toBe('填触发价')
    expect(ticketRequest('a', 'X', draft({ qty: ' ' }))).toBe('填数量')
    expect(
      ticketRequest('a', 'X', draft({ type: 'stop_limit', price: '10', stopPrice: '11', side: 'sell' })),
    ).toMatchObject({
      type: 'stop_limit',
      price: '10',
      stopPrice: '11',
      side: 'sell',
    })
  })
  it('止盈止损跟着入场单；一句话回显', () => {
    const request = ticketRequest('a', 'X', draft({ type: 'limit', price: '100', takeProfit: '110', stopLoss: '95' }))
    expect(request).toMatchObject({ takeProfit: '110', stopLoss: '95' })
    expect(typeof request === 'string' ? request : describeRequest(request)).toBe(
      '买 1 · 限价 @100（止盈 110，止损 95）',
    )
  })
  it('默认数量：1，外汇 1000', () => {
    expect(defaultQtyFor('crypto')).toBe('1')
    expect(defaultQtyFor('stocks')).toBe('1')
    expect(defaultQtyFor('forex')).toBe('1000')
  })
})
