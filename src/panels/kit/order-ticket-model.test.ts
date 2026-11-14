// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { defaultQtyFor } from '../../execution/replay-hints'
import { dec } from '@katanaview/ledger'
import {
  describeRequest,
  entryOf,
  feeOf,
  planOf,
  stepValue,
  tabOf,
  ticketRequest,
  type TicketDraft,
} from './order-ticket-model'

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

describe('下单面板：有效期进请求', () => {
  it('限价单选 IOC / post_only 会带 tif；GTC 和市价单不带', () => {
    const limit = { type: 'limit' as const, price: '60000' }
    expect(ticketRequest('a', 'X', draft({ ...limit, tif: 'IOC' }))).toMatchObject({ tif: 'IOC' })
    expect(ticketRequest('a', 'X', draft({ ...limit, tif: 'post_only' }))).toMatchObject({ tif: 'post_only' })
    expect(ticketRequest('a', 'X', draft({ ...limit, tif: 'GTC' }))).not.toHaveProperty('tif')
    expect(ticketRequest('a', 'X', draft({ tif: 'IOC' }))).not.toHaveProperty('tif')
    // 条件单场所不收有效期：止损限价选了也不带
    const stopLimit = { type: 'stop_limit' as const, price: '59000', stopPrice: '59500' }
    expect(ticketRequest('a', 'X', draft({ ...stopLimit, tif: 'post_only' }))).not.toHaveProperty('tif')
  })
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

describe('下单面板：步进、计划与估算（#387）', () => {
  it('条件单不带止盈止损，就算框里填了也不进请求', () => {
    const request = ticketRequest(
      'a',
      'X',
      draft({ type: 'stop', stopPrice: '101', takeProfit: '110', stopLoss: '95' }),
    )
    expect(request).not.toHaveProperty('takeProfit')
    expect(request).not.toHaveProperty('stopLoss')
    expect(tabOf('stop_limit')).toBe('conditional')
    expect(tabOf('limit')).toBe('limit')
  })
  it('− / + 按步长走一格：空框从参考价起，不在格子上的先对齐，走不到 0 以下', () => {
    expect(stepValue('', '100.05', '0.1', 1)).toBe('100.1')
    expect(stepValue('', '100.05', '0.1', -1)).toBe('100')
    expect(stepValue('', '100.1', '0.1', 1)).toBe('100.2')
    expect(stepValue('100.1', null, '0.1', 1)).toBe('100.2')
    expect(stepValue('100.13', null, '0.1', 1)).toBe('100.2')
    expect(stepValue('100.13', null, '0.1', -1)).toBe('100.1')
    expect(stepValue('0.01', null, '0.01', -1)).toBeNull()
    expect(stepValue('abc', null, '0.01', 1)).toBeNull()
    expect(stepValue('5', null, '0', 1)).toBe('6')
  })
  it('入场价：限价单用限价，止损单用触发价，市价单用最新价', () => {
    expect(entryOf('limit', { price: '99', stopPrice: '' }, '100')?.toFixed()).toBe('99')
    expect(entryOf('stop', { price: '', stopPrice: '101' }, '100')?.toFixed()).toBe('101')
    expect(entryOf('market', { price: '99', stopPrice: '' }, '100')?.toFixed()).toBe('100')
    expect(entryOf('market', { price: '', stopPrice: '' }, null)).toBeNull()
  })
  it('计划：做多 100 进、110 止盈、95 止损，2 个单位：赚 20、亏 10、2R；做空反过来', () => {
    const plan = planOf({
      side: 'buy',
      entry: dec('100'),
      qty: '2',
      contractSize: '1',
      takeProfit: '110',
      stopLoss: '95',
    })
    expect([plan.reward?.toFixed(), plan.risk?.toFixed(), plan.r?.toFixed()]).toEqual(['20', '10', '2'])
    const short = planOf({
      side: 'sell',
      entry: dec('100'),
      qty: '1',
      contractSize: '0.01',
      takeProfit: '90',
      stopLoss: '104',
    })
    expect([short.reward?.toFixed(), short.risk?.toFixed(), short.r?.toFixed()]).toEqual(['0.1', '0.04', '2.5'])
  })
  it('计划：止损在错的一边是负的风险，没有 R；缺止盈只有风险', () => {
    const wrong = planOf({
      side: 'buy',
      entry: dec('100'),
      qty: '1',
      contractSize: '1',
      takeProfit: '110',
      stopLoss: '105',
    })
    expect(wrong.risk?.toFixed()).toBe('-5')
    expect(wrong.r).toBeNull()
    const half = planOf({
      side: 'buy',
      entry: dec('100'),
      qty: '1',
      contractSize: '1',
      takeProfit: null,
      stopLoss: '95',
    })
    expect([half.reward, half.risk?.toFixed(), half.r]).toEqual([null, '5', null])
  })
  it('手续费：成交额 × 比例 + 数量 × 每单位', () => {
    expect(feeOf(dec('10000'), dec('2'), '0.0004', '0.5').toFixed()).toBe('5')
  })
})
