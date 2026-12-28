// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { textOf } from '../../i18n/text'
import { contractsForPct, pctOfAvailable } from '../kit/order/order-ticket-qty'
import {
  actionName,
  bboPrice,
  closable,
  layoutOf,
  midpointPrice,
  paperMarginAvailable,
  paperSpotFunds,
  demoMarginAvailable,
  reduceBlock,
  ticketKey,
} from './ticket-actions'

const book = { bid: 100, ask: 101 }

describe('票据的账户边界', () => {
  const account = { id: 'paper-a', currency: 'USDT' }
  const view = {
    accountId: account.id,
    currency: account.currency,
    fundsKnown: true,
    available: '1200',
    balance: '2000',
  }
  const basis = { contractSize: '0.01', faceValue: '0.01', margin: true, price: '60000', leverage: 20 }

  it('只有换账户、换品种才创建新表单', () => {
    const instrument = 'BTCUSDT-PERP.BINANCE'
    const before = ticketKey(account.id, instrument)
    expect(ticketKey(account.id, instrument)).toBe(before)
    expect(ticketKey('paper-b', instrument)).not.toBe(before)
    expect(ticketKey(account.id, 'ETHUSDT-PERP.BINANCE')).not.toBe(before)
  })
  it('交易所模拟盘仅使用同场所同币种的可用资金，不混用权益、断线快照或实盘', () => {
    const venue = {
      link: 'connected' as const,
      linkAt: 0,
      baselined: true,
      hedge: false,
      mismatch: [],
      balances: {
        at: 0,
        equityUsd: null,
        items: [{ ccy: 'USDT', available: '42', equity: '100', frozen: '58', equityUsd: '100' }],
      },
    }
    const demo = { source: 'sim' as const, currency: 'USDT', external: { provider: 'okx', ref: 'test' }, venue }
    const market = { venue: 'OKX', quote: 'USDT' }
    expect(demoMarginAvailable(demo, market)).toBe('42')
    expect(demoMarginAvailable(demo, { ...market, venue: 'BINANCE' })).toBeNull()
    expect(demoMarginAvailable(demo, { ...market, quote: 'USDC' })).toBeNull()
    expect(demoMarginAvailable({ ...demo, source: 'live' }, market)).toBeNull()
    expect(demoMarginAvailable({ ...demo, venue: { ...venue, link: 'disconnected' } }, market)).toBeNull()
    expect(demoMarginAvailable({ ...demo, venue: { ...venue, balances: null } }, market)).toBeNull()
  })
  it('无草稿也能按账户的可用保证金计算比例，不按账面余额猜', () => {
    const funds = paperMarginAvailable(account, view)
    expect(funds).toBe('1200')
    expect(pctOfAvailable(null, funds, basis)).toBe(0)
    expect(contractsForPct(25, funds, basis, '1')?.toFixed()).toBe('10')
    expect(pctOfAvailable(dec('10'), funds, basis)).toBe(25)
    expect(pctOfAvailable(null, funds, { ...basis, leverage: null })).toBeNull()
    expect(pctOfAvailable(null, funds, { ...basis, price: null })).toBeNull()
  })
  it('别的账户、错币种、资金未知和缺价都不借用余额，真实零值保留', () => {
    expect(paperMarginAvailable(account, null)).toBeNull()
    expect(paperMarginAvailable(account, { ...view, accountId: 'paper-b' })).toBeNull()
    expect(paperMarginAvailable(account, { ...view, currency: 'CNY' })).toBeNull()
    expect(paperMarginAvailable(account, { ...view, fundsKnown: false })).toBeNull()
    expect(paperMarginAvailable(account, { ...view, available: null })).toBeNull()
    expect(paperMarginAvailable(account, { ...view, available: '0' })).toBe('0')
  })
})

describe('中间价快选', () => {
  it('按十进制取买卖中点，半跳照票据跳数四舍五入', () => {
    expect(midpointPrice(book, '0.1')).toBe('100.5')
    expect(midpointPrice(book, '1')).toBe('101')
    expect(midpointPrice({ bid: 0.1, ask: 0.2 }, '0.01')).toBe('0.15')
    expect(midpointPrice({ bid: 97.5, ask: 102.5 }, '2.5')).toBe('100')
  })
  it('缺边、倒挂、非正报价或无效跳动都不填价', () => {
    expect(midpointPrice(null, '1')).toBeNull()
    expect(midpointPrice({ bid: null, ask: 100 }, '1')).toBeNull()
    expect(midpointPrice({ bid: 99, ask: null }, '1')).toBeNull()
    expect(midpointPrice({ bid: 101, ask: 100 }, '1')).toBeNull()
    expect(midpointPrice({ bid: 0, ask: 101 }, '1')).toBeNull()
    expect(midpointPrice({ bid: 100, ask: Infinity }, '1')).toBeNull()
    expect(midpointPrice(book, '0')).toBeNull()
    expect(midpointPrice(book, '')).toBeNull()
  })
})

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

describe('加密模拟盘的现货：买入能花多少（#3255）', () => {
  it('没有持仓：「可用」就是真能花的，不是余额；有钱被占着就写出来', () => {
    expect(paperSpotFunds('2977', '736.5', false)).toEqual({ available: '736.5', capped: '736.5' })
    expect(paperSpotFunds('3000', '3000', false)).toEqual({ available: '3000', capped: null })
  })
  it('手里有这个币：「可用」仍是余额，免得卖出被挡；真能花的另写', () => {
    expect(paperSpotFunds('2977', '236', true)).toEqual({ available: '2977', capped: '236' })
  })
  it('服务还没算出来：没有持仓时先等，不拿余额充数', () => {
    expect(paperSpotFunds('3000', null, false)).toEqual({ available: null, capped: null })
  })
})
