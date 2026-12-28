// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { defaultQtyFor } from '../../../execution/replay-hints'
import { dec } from '@katanaview/ledger'
import { describeRequest, entryOf, feeOf, planOf, tabOf, ticketRequest, type TicketDraft } from './order-ticket-model'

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

describe('下单面板：止盈止损的触发价类型进请求', () => {
  const exits = { type: 'limit' as const, price: '100', takeProfit: '110', stopLoss: '95' }

  it('选了标记价、指数价才带；最新价是默认，不带；没填价的那一边不带类型', () => {
    expect(
      ticketRequest('a', 'X', draft({ ...exits, takeProfitTrigger: 'mark', stopLossTrigger: 'index' })),
    ).toMatchObject({ takeProfitTrigger: 'mark', stopLossTrigger: 'index' })
    const plain = ticketRequest('a', 'X', draft({ ...exits, takeProfitTrigger: 'last', stopLossTrigger: 'last' }))
    expect(plain).not.toHaveProperty('takeProfitTrigger')
    expect(plain).not.toHaveProperty('stopLossTrigger')
    expect(ticketRequest('a', 'X', draft({ ...exits, takeProfit: '', takeProfitTrigger: 'mark' }))).not.toHaveProperty(
      'takeProfitTrigger',
    )
  })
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
  it('计划委托提交后的回显叫「计划委托」，不叫止损', () => {
    const stop = ticketRequest('a', 'X', draft({ type: 'stop', stopPrice: '101' }))
    const stopLimit = ticketRequest('a', 'X', draft({ type: 'stop_limit', stopPrice: '101', price: '100' }))
    expect(typeof stop === 'string' ? stop : describeRequest(stop)).toBe('买 1 · 计划委托 触发 101')
    // 数量带千分位（#3044）
    expect(
      describeRequest({ account: 'a', instrument: 'x', side: 'buy', type: 'market', qty: '12800', tif: 'at_open' }),
    ).toBe('买 12,800 · 次日开盘')
    expect(typeof stopLimit === 'string' ? stopLimit : describeRequest(stopLimit)).toBe(
      '买 1 · 计划委托 触发 101 限价 100',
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

describe('下单面板：DAY / OCO / 触发平仓进请求（ATAS #843）', () => {
  it('DAY 可随限价与计划委托提交，市价单忽略；OCO 组名裁剪后提交，触发平仓仅限非市价单', () => {
    expect(ticketRequest('a', 'X', draft({ type: 'limit', price: '100', tif: 'DAY' }))).toMatchObject({ tif: 'DAY' })
    expect(ticketRequest('a', 'X', draft({ type: 'stop', stopPrice: '105', tif: 'DAY' }))).toMatchObject({ tif: 'DAY' })
    expect(
      ticketRequest('a', 'X', draft({ type: 'stop_limit', stopPrice: '105', price: '106', tif: 'DAY' })),
    ).toMatchObject({ tif: 'DAY' })
    expect(ticketRequest('a', 'X', draft({ type: 'market', tif: 'DAY' }))).not.toHaveProperty('tif')
    expect(
      ticketRequest('a', 'X', draft({ type: 'limit', price: '100', ocoGroupId: ' grp-1 ', closeOnTrigger: true })),
    ).toMatchObject({ ocoGroupId: 'grp-1', closeOnTrigger: true })
    expect(
      ticketRequest('a', 'X', draft({ type: 'market', ocoGroupId: '   ', closeOnTrigger: true })),
    ).not.toHaveProperty('closeOnTrigger')
  })
})
