// SPDX-License-Identifier: AGPL-3.0-only
import { computeSizing, type OrderDraft } from '@katana-ui/react/blocks'
import { describe, expect, it } from 'vite-plus/test'
import { dec, liveSellBalance, type Order } from '@katanaview/ledger'
import { paperRequest } from './paper-draft'

const context = {
  account: 'paper',
  instrument: 'BTCUSDT-PERP.BINANCE',
  contractSize: '0.01',
  qtyStep: '0.001',
  tickSize: '0.1',
}
const sizing = computeSizing({
  spec: { contractValue: 0.01, lotSize: 0.1 },
  side: 'buy',
  mode: 'quantity',
  price: 100,
  amount: 3.59,
  leverage: 2,
  fees: { open: 0, close: 0 },
})
const draft: OrderDraft = {
  side: 'buy',
  type: 'limit',
  price: 100,
  contracts: sizing.contracts,
  leverage: 2,
  marginMode: 'cross',
  reduceOnly: false,
  sizing,
}

describe('模拟票据接入网关', () => {
  it('首笔双腿只占 100 股，票据能卖掉第二笔的 50 股零头', () => {
    const instrument = '600519.XSHG'
    const orders = ['limit', 'stop'].map(
      (type) =>
        ({
          id: type,
          accountId: context.account,
          instrument,
          side: 'sell',
          type,
          state: 'working',
          parentId: 'entry',
          exchangeOrderId: 'bracket:entry',
          qty: '100',
          filledQty: '0',
        }) as Order,
    )
    const balance = liveSellBalance(dec('150'), orders, context.account, instrument).toString()
    expect(balance).toBe('50')
    expect(
      paperRequest(
        { ...draft, side: 'sell', contracts: 50 },
        { ...context, instrument, contractSize: '1', qtyStep: '100', min: '100', balance },
      ),
    ).toMatchObject({ qty: '50' })
  })
  it('主板持有 350 股时可卖 150 股，零头已挂出后不可重复申报', () => {
    const stock = {
      ...context,
      instrument: '600519.XSHG',
      contractSize: '1',
      qtyStep: '100',
      min: '100',
      balance: '350',
    }
    const sale = { ...draft, side: 'sell' as const, contracts: 150 }
    expect(paperRequest(sale, stock)).toMatchObject({ qty: '150' })
    expect(typeof paperRequest(sale, { ...stock, balance: '300' })).toBe('string')
  })
  it('沿用库算出的张数，只换一次基础单位；止盈和止损都使用选中的触发价', () => {
    expect(paperRequest({ ...draft, takeProfit: 105, stopLoss: 95, triggerPrice: 'mark' }, context)).toEqual({
      account: context.account,
      instrument: context.instrument,
      type: 'limit',
      side: 'buy',
      qty: '0.035',
      price: '100',
      reduceOnly: false,
      takeProfit: '105',
      stopLoss: '95',
      takeProfitTrigger: 'mark',
      stopLossTrigger: 'mark',
    })
  })

  it('卖出市价只减仓不带限价，未设置的腿不带触发类型', () => {
    expect(
      paperRequest({ ...draft, side: 'sell', type: 'market', reduceOnly: true, triggerPrice: 'mark' }, context),
    ).toEqual({
      account: context.account,
      instrument: context.instrument,
      type: 'market',
      side: 'sell',
      qty: '0.035',
      reduceOnly: true,
    })
    const leg = paperRequest({ ...draft, type: 'market', stopLoss: 96, triggerPrice: 'index' }, context)
    expect(leg).toMatchObject({ stopLoss: '96', stopLossTrigger: 'index' })
    expect(leg).not.toHaveProperty('takeProfitTrigger')
    expect(paperRequest({ ...draft, takeProfit: 104, triggerPrice: 'last' }, context)).not.toHaveProperty(
      'takeProfitTrigger',
    )
  })

  it('收敛张数、限价和保护价浮点尾差，保留非十进制幂步进', () => {
    expect(
      paperRequest(
        { ...draft, contracts: 0.1 + 0.2, price: 100.1 + 0.2, takeProfit: 105.1 + 0.2, stopLoss: 90.1 + 0.2 },
        context,
      ),
    ).toMatchObject({ qty: '0.003', price: '100.3', takeProfit: '105.3', stopLoss: '90.3' })
    expect(paperRequest({ ...draft, price: 12.25 }, { ...context, tickSize: '0.25' })).toMatchObject({ price: '12.25' })
  })

  it('微小价格、合约面值和步进用普通十进制字符串，无步进时不擅自取整', () => {
    expect(
      paperRequest(
        { ...draft, contracts: 2, price: 1e-8 },
        { ...context, contractSize: '1e-7', qtyStep: '1e-8', tickSize: '1e-8' },
      ),
    ).toMatchObject({ qty: '0.0000002', price: '0.00000001' })
    expect(paperRequest({ ...draft, contracts: 0.001 }, { ...context, qtyStep: '0' })).toMatchObject({ qty: '0.00001' })
  })

  it('真实错档、非法规格、缺限价和非有限数提示错误，不吞掉保护腿或擅改价格数量', () => {
    for (const patch of [
      { contracts: 1.25 },
      { price: 100.01 },
      { price: undefined },
      { contracts: Infinity },
      { stopLoss: NaN },
      { takeProfit: 0 },
    ])
      expect(typeof paperRequest({ ...draft, ...patch }, context)).toBe('string')
    for (const patch of [{ contractSize: '0' }, { qtyStep: 'bad' }, { tickSize: '-1' }])
      expect(typeof paperRequest(draft, { ...context, ...patch })).toBe('string')
  })
})
