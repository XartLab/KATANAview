// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { intradayMark, stripValues } from './account-strip'

const view = (over: Partial<AccountMarginView> = {}): AccountMarginView => ({
  accountId: 'a',
  currency: 'USDT',
  balance: '10000',
  equity: '9850',
  crossMargin: '750',
  isolatedMargin: '0',
  reserved: '0',
  available: '9100',
  maintenance: '74.25',
  unrealized: '-150',
  missingPrice: [],
  fundsKnown: true,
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

  it('保证金余量 = (权益 − 维持保证金) ÷ 权益；没有仓位是 100%', () => {
    expect(stripValues(view(), row).buffer).toBeCloseTo((9850 - 74.25) / 9850, 10)
    expect(stripValues(view({ maintenance: '0' }), { ...row, openPnl: '0' }).buffer).toBe(1)
  })

  it('读不到的项是 null，不拿别的数顶：没有读数、缺行情、权益不是正数', () => {
    expect(stripValues(null, undefined)).toEqual({
      unrealized: null,
      realized: null,
      equity: null,
      margin: null,
      available: null,
      buffer: null,
    })
    expect(stripValues(view({ maintenance: null }), { ...row, openPnl: null })).toMatchObject({
      unrealized: null,
      equity: null,
      buffer: null,
    })
    expect(stripValues(view(), { ...row, balance: '100', openPnl: '-150' }).buffer).toBeNull()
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
