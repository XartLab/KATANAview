// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { remainingQty, tradeStep } from './trade-inputs'

describe('图上拖价的最小价位', () => {
  it('首单前按行情品种的步长，显示精度和旧台账规格都不覆盖它', () => {
    const instrument = { venue: 'BINANCE', precision: 2, tickSize: 0.1 }
    expect(tradeStep(instrument, undefined)).toBe(0.1)
    expect(tradeStep(instrument, '0.01')).toBe(0.1)
  })

  it('品种规则优先于目录里的通用步长', () => {
    expect(tradeStep({ venue: 'XSHE', precision: 2, kind: 'fund', tickSize: 0.01 }, undefined)).toBe(0.001)
  })

  it('没有可用目录时只回退同一品种的有效台账规格', () => {
    expect(tradeStep(null, '0.25')).toBe(0.25)
    expect(tradeStep({ venue: 'BINANCE', precision: 4, tickSize: 0 }, '0.005')).toBe(0.005)
    for (const tick of [undefined, '0', '-1', 'Infinity', 'NaN']) expect(tradeStep(null, tick)).toBeUndefined()
  })
})

describe('图上改单确认', () => {
  const paper = { id: '1', accountId: 'paper', qty: '1.25', filledQty: '0.1' }
  const replay = { id: '1', accountId: 'replay', qty: '5', filledQty: '0' }

  it('没有持仓也能按订单账户算剩余量，不混用回放同号订单', () => {
    expect(remainingQty([paper, replay], 'paper', '1')).toBe('1.15')
    expect(remainingQty([paper, replay], 'replay', '1')).toBe('5')
    expect(remainingQty([paper, replay], 'other', '1')).toBeNull()
    expect(remainingQty([paper, replay], 'replay', '2')).toBeNull()
  })

  it('全部账户只有订单号唯一才算金额', () => {
    expect(remainingQty([paper], null, '1')).toBe('1.15')
    expect(remainingQty([paper, replay], null, '1')).toBeNull()
  })
})
