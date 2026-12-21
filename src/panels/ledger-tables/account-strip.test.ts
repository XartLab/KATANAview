// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { stripValues } from './account-strip'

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
