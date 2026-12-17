// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { textOf } from '../../i18n/text'
import { actionName, bboPrice, closable, layoutOf, reduceBlock } from './ticket-actions'

const book = { bid: 100, ask: 101 }

describe('对手价 / 排队价', () => {
  it('对手价：买看卖一、卖看买一；排队价反过来', () => {
    expect(bboPrice('counter', 'buy', book)).toBe('101')
    expect(bboPrice('counter', 'sell', book)).toBe('100')
    expect(bboPrice('queue', 'buy', book)).toBe('100')
    expect(bboPrice('queue', 'sell', book)).toBe('101')
  })
  it('那一档没有、没有盘口是 null', () => {
    expect(bboPrice('counter', 'buy', { bid: 100, ask: null })).toBeNull()
    expect(bboPrice('queue', 'sell', null)).toBeNull()
  })
})

describe('按钮的方向名', () => {
  it('永续开仓开多 / 开空，平仓卖钮是平多、买钮是平空；现货买入 / 卖出', () => {
    expect(textOf(actionName('open', 'buy', true))).toBe('开多')
    expect(textOf(actionName('open', 'sell', true))).toBe('开空')
    expect(textOf(actionName('close', 'sell', true))).toBe('平多')
    expect(textOf(actionName('close', 'buy', true))).toBe('平空')
    expect(textOf(actionName('close', 'sell', false))).toBe('卖出')
  })
})

describe('可平', () => {
  it('多 2：卖钮可平 2、买钮 0；空 3：买钮 3；没有仓位都是 0', () => {
    expect(closable('sell', dec('2')).toFixed()).toBe('2')
    expect(closable('buy', dec('2')).toFixed()).toBe('0')
    expect(closable('buy', dec('-3')).toFixed()).toBe('3')
    expect(closable('sell', null).toFixed()).toBe('0')
  })
})

describe('按持仓模式排版', () => {
  it('双向持仓的合约：开仓 | 平仓页签；净持仓的合约：只减仓勾选；现货两样都没有', () => {
    expect(layoutOf(true, 'hedge')).toBe('tabs')
    expect(layoutOf(true, 'netting')).toBe('reduce')
    expect(layoutOf(false, 'hedge')).toBe('plain')
    expect(layoutOf(false, 'netting')).toBe('plain')
  })
  it('净持仓的按钮叫买入 / 卖出，双向持仓才叫开多 / 开空', () => {
    expect(textOf(actionName('open', 'buy', layoutOf(true, 'netting') === 'tabs'))).toBe('买入')
    expect(textOf(actionName('open', 'buy', layoutOf(true, 'hedge') === 'tabs'))).toBe('开多')
  })
})

describe('只减仓这一边下不下得了', () => {
  it('没有那一边的仓位、超过能减的量；刚好够放行', () => {
    expect(reduceBlock(dec('0'), dec('1'))).toBe('none')
    expect(reduceBlock(dec('2'), dec('2.5'))).toBe('over')
    expect(reduceBlock(dec('2'), dec('2'))).toBeNull()
    expect(reduceBlock(dec('2'), null)).toBeNull()
  })
})
