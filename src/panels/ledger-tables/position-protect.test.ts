// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Account } from '@katanaview/ledger'
import {
  breakevenPrice,
  draftFrom,
  protectAvailability,
  protectionChange,
  ticksFromAvg,
  ticksText,
} from './position-protect'

beforeAll(() => activateLocale('zh-CN'))

const account = (source: Account['source'], id = 'a1') =>
  ({ id, name: 'A', source, archivedAt: null, currency: 'USDT' }) as unknown as Account
const leg = { accountId: 'a1', instrument: 'X', leg: 'net' as const, qty: '2' }

describe('protectAvailability', () => {
  it('只有正在回放的回放账户能挂', () => {
    expect(protectAvailability([leg], account('replay'), 'a1').ok).toBe(true)
    expect(protectAvailability([leg], account('replay'), 'other').ok).toBe(false)
    expect(protectAvailability([leg], account('manual'), 'a1').ok).toBe(false)
    expect(protectAvailability([leg], account('sim'), 'a1').why).toContain('交易所不支持')
    expect(protectAvailability([leg, leg], account('replay'), 'a1').ok).toBe(false)
    expect(protectAvailability([{ ...leg, leg: 'long' as never }], account('replay'), 'a1').ok).toBe(false)
  })
})

describe('protectionChange', () => {
  const current = { takeProfit: '110', stopLoss: null }
  it('只给改过的一边；取消勾选是 null', () => {
    expect(protectionChange(current, draftFrom(current))).toEqual({ change: {} })
    expect(
      protectionChange(current, { takeProfit: { on: false, price: '110' }, stopLoss: { on: true, price: '95' } }),
    ).toEqual({ change: { takeProfit: null, stopLoss: '95' } })
    expect(
      protectionChange(current, { takeProfit: { on: true, price: '110.0' }, stopLoss: { on: false, price: '' } }),
    ).toEqual({ change: {} })
  })
  it('价不合法报那一边', () => {
    expect(
      protectionChange(current, { takeProfit: { on: true, price: '110' }, stopLoss: { on: true, price: 'abc' } }),
    ).toMatchObject({ leg: 'stopLoss' })
  })
})

describe('ticks 与保本价', () => {
  it('距均价的跳数带方向，读不出是 null', () => {
    expect(ticksFromAvg('101.2', '100', '0.1')).toBe(12)
    expect(ticksFromAvg('99', '100', '0.5')).toBe(-2)
    expect(ticksFromAvg('99', '100', '0')).toBeNull()
    expect(ticksText(12)).toBe('距均价 +12 跳')
    expect(ticksText(-2)).toBe('距均价 −2 跳')
    expect(ticksText(null)).toBe('—')
  })
  it('保本价按价位取整到不亏的一边', () => {
    expect(breakevenPrice('100.03', '1', '0.1')).toBe('100.1')
    expect(breakevenPrice('100.03', '-1', '0.1')).toBe('100')
    expect(breakevenPrice('100.03', '1', '0')).toBe('100.03')
  })
})
