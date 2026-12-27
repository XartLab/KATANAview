// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { cashStripValues, intradayMark, STRIP_ITEMS, stripValues } from './account-strip'

const view = (over: Partial<AccountMarginView> = {}): AccountMarginView => ({
  accountId: 'a',
  positions: [],
  currency: 'USDT',
  balance: '10000',
  equity: '9850',
  marginFunds: '10000',
  crossMargin: '750',
  isolatedMargin: '0',
  reserved: '0',
  available: '9100',
  collateral: '9850',
  usage: '0.0761',
  buffer: '0.9925',
  reached: false,
  maintenance: '74.25',
  unrealized: '-150',
  missingPrice: [],
  fundsKnown: true,
  spotAvailable: null,
  holdings: [],
  priceStoppedAt: null,
  clockOff: false,
  ...over,
})
const row = { balance: '10000', closedPnl: '-31413.4', openPnl: '-150' }

describe('账户条', () => {
  it('盈亏与余额取账户表那一行，权益 = 余额 + 浮动盈亏；占用 = 全仓 + 逐仓，可用取网关的', () => {
    const values = stripValues(view(), row)
    expect(values.unrealized?.toFixed()).toBe('-150')
    expect(values.realized?.toFixed()).toBe('-31413.4')
    expect(values.equity?.toFixed()).toBe('9850')
    expect(values.margin?.toFixed()).toBe('750')
    expect(values.available?.toFixed()).toBe('9100')
  })

  it('保证金余量和到没到强平线照服务给的写，不拿别的数重算', () => {
    expect(stripValues(view(), row)).toMatchObject({ buffer: 0.9925, reached: false })
    expect(stripValues(view({ buffer: '-0.052', reached: true, marginFunds: '9000' }), row)).toMatchObject({
      buffer: -0.052,
      reached: true,
    })
  })

  it('读不到的项是 null，不拿别的数顶：没有读数、缺行情、权益不是正数', () => {
    expect(stripValues(null, undefined)).toEqual({
      unrealized: null,
      realized: null,
      equity: null,
      margin: null,
      available: null,
      buffer: null,
      reached: false,
    })
    expect(
      stripValues(view({ buffer: null, maintenance: null, unrealized: null, equity: null }), { ...row, openPnl: null }),
    ).toMatchObject({
      unrealized: null,
      equity: null,
      buffer: null,
    })
    // 押着的已经亏光：没有比例可写，但到强平线是真的
    expect(stripValues(view({ buffer: null, reached: true }), row)).toMatchObject({ buffer: null, reached: true })
  })
})

describe('A 股模拟盘的估与定版（#3044）', () => {
  const at = (text: string) => Date.parse(`${text}+08:00`)
  it('交易日 09:15 到 15:05 是估；收盘定版以后是当天，开盘前与休市日是上一个交易日', () => {
    expect(intradayMark(at('2026-09-30T10:00:00'))).toEqual({ kind: 'estimate' })
    expect(intradayMark(at('2026-09-30T15:04:59'))).toEqual({ kind: 'estimate' })
    expect(intradayMark(at('2026-09-30T15:05:00'))).toEqual({ kind: 'settled', day: '2026-09-30' })
    expect(intradayMark(at('2026-09-30T09:00:00'))).toEqual({ kind: 'settled', day: '2026-09-29' })
    // 国庆休市（10-01 至 10-07）：定版停在 09-30
    expect(intradayMark(at('2026-10-03T11:00:00'))).toEqual({ kind: 'settled', day: '2026-09-30' })
  })
})

describe('A 股现金账户的账户条（#3044）', () => {
  it('不画保证金的格：占用保证金、保证金余量换成现金、持仓市值', () => {
    expect(STRIP_ITEMS.cash).not.toContain('margin')
    expect(STRIP_ITEMS.cash).not.toContain('buffer')
    expect(STRIP_ITEMS.cash).toEqual(['unrealized', 'realized', 'equity', 'cash', 'marketValue', 'available'])
    expect(STRIP_ITEMS.margin).toContain('margin')
  })
  it('都取服务那份快照：持仓市值 = 权益 − 现金，可用照服务给的；快照没到全是空的', () => {
    const values = cashStripValues({ equity: '1001000', marginFunds: '990000', spotAvailable: '984500' })
    expect(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value?.toFixed()]))).toEqual({
      equity: '1001000',
      cash: '990000',
      marketValue: '11000',
      available: '984500',
    })
    expect(cashStripValues(null)).toEqual({ equity: null, cash: null, marketValue: null, available: null })
  })
})
