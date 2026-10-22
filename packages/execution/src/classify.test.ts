// SPDX-License-Identifier: AGPL-3.0-only
import { dec, legComment, PROTECTION_TAG } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { classifyAmend, classifyCancel, classifyMargin, classifyPlace, classifyProtection } from './classify.ts'

// 按风险变化给动作分类（决策记录 0029 第 4 节）：每一行都有一条断言。

const ZERO = dec('0')
const long = dec('2')
const short = dec('-2')

describe('classifyPlace：下单、反手、接受待确认订单', () => {
  it('空仓上的单、同向的单是增加', () => {
    expect(classifyPlace({ side: 'buy', qty: dec('1'), withExits: false }, ZERO, ZERO)).toBe('increase')
    expect(classifyPlace({ side: 'buy', qty: dec('1'), withExits: false }, long, ZERO)).toBe('increase')
    expect(classifyPlace({ side: 'sell', qty: dec('1'), withExits: false }, short, ZERO)).toBe('increase')
  })

  it('反向且不超过持仓的单是减少；超过持仓（连反手）是增加', () => {
    expect(classifyPlace({ side: 'sell', qty: dec('1'), withExits: false }, long, ZERO)).toBe('reduce')
    expect(classifyPlace({ side: 'sell', qty: dec('2'), withExits: false }, long, ZERO)).toBe('reduce')
    expect(classifyPlace({ side: 'sell', qty: dec('3'), withExits: false }, long, ZERO)).toBe('increase')
    expect(classifyPlace({ side: 'buy', qty: dec('3'), withExits: false }, short, ZERO)).toBe('increase')
  })

  it('已经挂着的反向单占了可平的额度：再挂的超出部分是增加', () => {
    expect(classifyPlace({ side: 'sell', qty: dec('1'), withExits: false }, long, dec('1'))).toBe('reduce')
    expect(classifyPlace({ side: 'sell', qty: dec('1.5'), withExits: false }, long, dec('1'))).toBe('increase')
  })

  it('带止盈止损的括号单整张按增加算', () => {
    expect(classifyPlace({ side: 'sell', qty: dec('1'), withExits: true }, long, ZERO)).toBe('increase')
  })
})

describe('classifyCancel：撤单', () => {
  const protection = (leg: 'takeProfit' | 'stopLoss') => legComment(PROTECTION_TAG, leg)

  it('撤止损（出场腿里的 stop、stop_limit）是增加', () => {
    expect(classifyCancel({ comment: protection('stopLoss'), type: 'stop' })).toBe('increase')
    expect(classifyCancel({ comment: protection('stopLoss'), type: 'stop_limit' })).toBe('increase')
  })

  it('撤止盈、撤入场单、撤别的挂单不增加', () => {
    expect(classifyCancel({ comment: protection('takeProfit'), type: 'limit' })).toBe('neutral')
    expect(classifyCancel({ comment: '', type: 'limit' })).toBe('neutral')
    expect(classifyCancel({ comment: '', type: 'stop' })).toBe('neutral')
  })
})

describe('classifyAmend：改单', () => {
  const order = (over: Record<string, unknown> = {}) =>
    ({
      side: 'sell',
      type: 'limit',
      comment: '',
      qty: '1',
      filledQty: '0',
      stopPrice: null,
      ...over,
    }) as Parameters<typeof classifyAmend>[0]
  const stopLeg = (over: Record<string, unknown> = {}) =>
    order({ type: 'stop', comment: legComment(PROTECTION_TAG, 'stopLoss'), stopPrice: '90', ...over })

  it('出场止损：卖出止损往下挪（挪远）是增加，往上挪（挪近）放行；加量是增加，缩量放行', () => {
    expect(classifyAmend(stopLeg(), { stopPrice: dec('80') }, long, ZERO)).toBe('increase')
    expect(classifyAmend(stopLeg(), { stopPrice: dec('95') }, long, ZERO)).toBe('neutral')
    expect(classifyAmend(stopLeg(), { qty: dec('2') }, long, ZERO)).toBe('increase')
    expect(classifyAmend(stopLeg(), { qty: dec('0.5') }, long, ZERO)).toBe('neutral')
  })

  it('买入止损（空仓的保护）往上挪才是挪远', () => {
    const buyStop = stopLeg({ side: 'buy', stopPrice: '110' })
    expect(classifyAmend(buyStop, { stopPrice: dec('120') }, short, ZERO)).toBe('increase')
    expect(classifyAmend(buyStop, { stopPrice: dec('105') }, short, ZERO)).toBe('neutral')
  })

  it('普通的单：改后仍是减仓的是减少；原来就是开仓单、没加量的是中性；加量是增加', () => {
    expect(classifyAmend(order({ side: 'sell' }), { price: dec('100') }, long, ZERO)).toBe('reduce')
    expect(classifyAmend(order({ side: 'buy' }), { price: dec('100') }, long, ZERO)).toBe('neutral')
    expect(classifyAmend(order({ side: 'buy' }), { qty: dec('2') }, long, ZERO)).toBe('increase')
    // 减仓单加量到超出持仓：变成增加
    expect(classifyAmend(order({ side: 'sell' }), { qty: dec('5') }, long, ZERO)).toBe('increase')
  })
})

describe('classifyProtection：持仓上的止盈止损', () => {
  it('新设止损、收紧是减少；移除、放松是增加；不动是中性', () => {
    expect(classifyProtection({ current: null, next: dec('90') }, true)).toBe('reduce')
    expect(classifyProtection({ current: dec('90'), next: dec('95') }, true)).toBe('reduce')
    expect(classifyProtection({ current: dec('90'), next: null }, true)).toBe('increase')
    expect(classifyProtection({ current: dec('90'), next: dec('85') }, true)).toBe('increase')
    expect(classifyProtection({ current: dec('90'), next: undefined }, true)).toBe('neutral')
    expect(classifyProtection({ current: null, next: null }, true)).toBe('neutral')
  })

  it('空仓的止损方向相反：往上挪才是放松', () => {
    expect(classifyProtection({ current: dec('110'), next: dec('115') }, false)).toBe('increase')
    expect(classifyProtection({ current: dec('110'), next: dec('105') }, false)).toBe('reduce')
  })
})

describe('classifyMargin：杠杆与保证金模式', () => {
  const current = { mode: 'cross', leverage: 10 }
  it('提高杠杆、改模式是增加；降低杠杆是减少；没变是中性', () => {
    expect(classifyMargin(current, { kind: 'leverage', leverage: 15 })).toBe('increase')
    expect(classifyMargin(current, { kind: 'leverage', leverage: 5 })).toBe('reduce')
    expect(classifyMargin(current, { kind: 'leverage', leverage: 10 })).toBe('neutral')
    expect(classifyMargin(current, { kind: 'mode', mode: 'isolated' })).toBe('increase')
    expect(classifyMargin(current, { kind: 'mode', mode: 'cross' })).toBe('neutral')
  })
})
