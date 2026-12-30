// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Account, Order } from '@katanaview/ledger'
import {
  breakevenPrice,
  draftFrom,
  protectAvailability,
  protectionChange,
  stopExitOf,
  ticksFromAvg,
  ticksText,
} from './position-protect'

beforeAll(() => activateLocale('zh-CN'))

const account = (source: Account['source'], id = 'a1') =>
  ({ id, name: 'A', source, archivedAt: null, currency: 'USDT' }) as unknown as Account
const leg = { accountId: 'a1', instrument: 'X', leg: 'net' as const, qty: '2' }

describe('protectAvailability', () => {
  it('正在回放的回放账户与装了场所的本机模拟盘能挂', () => {
    const live = { accountId: 'a1', tradable: () => true }
    expect(protectAvailability([leg], account('replay'), live).ok).toBe(true)
    expect(protectAvailability([leg], account('replay'), { accountId: 'other' }).ok).toBe(false)
    expect(protectAvailability([leg], account('manual'), live).ok).toBe(false)
    expect(protectAvailability([leg], account('sim'), live).why).toContain('交易所不支持')
    expect(protectAvailability([leg, leg], account('replay'), live).ok).toBe(false)
    expect(protectAvailability([{ ...leg, leg: 'long' as never }], account('replay'), live).ok).toBe(false)
    // 本机模拟盘：场所装配了就能挂（跟平仓同一条路由），没装说清楚，不当成实盘
    expect(protectAvailability([leg], account('paper'), live).ok).toBe(true)
    const none = protectAvailability([leg], account('paper'), { accountId: null, tradable: () => false })
    expect(none.ok).toBe(false)
    expect(none.why).toContain('模拟盘场所')
  })
})

describe('交易所账户的 protectAvailability', () => {
  const of = (provider: string) => ({ ...account('sim'), external: { provider } }) as unknown as Account
  it('OKX 不能单独挂，币安连着就能挂，没连上说没连上', () => {
    expect(protectAvailability([leg], of('okx'), { accountId: null, tradable: () => true }).why).toContain(
      '交易所不支持',
    )
    expect(protectAvailability([leg], of('binance'), { accountId: null, tradable: () => true }).ok).toBe(true)
    const off = protectAvailability([leg], of('binance'), { accountId: null, tradable: () => false })
    expect(off.why).toContain('没连上')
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

it('保护框接着改的规则只认管着这个仓位的止损，不认未成交入场单带的附件', () => {
  const request = { accountId: 'a1', instrument: 'X' }
  const auto = (after: string) => ({ breakeven: { unit: 'ticks' as const, after, offset: '0' } })
  const order = (id: string, patch: object) =>
    ({ ...request, id, side: 'sell', type: 'stop', state: 'working', filledQty: '0', comment: '', ...patch }) as Order
  const attached = order('sl', {
    parentId: 'entry',
    exchangeOrderId: 'bracket:entry',
    exit: { leg: 'stopLoss', protection: false, auto: auto('5') },
  })
  const waiting = order('entry', { side: 'buy', type: 'limit', exchangeOrderId: null })
  expect(stopExitOf([waiting, attached], request, '1')).toBeUndefined()
  expect(stopExitOf([waiting, attached], request, '1', 'entry')?.auto).toEqual(auto('5'))
  expect(stopExitOf([{ ...waiting, state: 'filled', filledQty: '1' }, attached], request, '1')?.auto).toEqual(auto('5'))
  const own = order('own', { exchangeOrderId: null, exit: { leg: 'stopLoss', protection: true, auto: auto('9') } })
  expect(stopExitOf([waiting, attached, own], request, '1')?.auto).toEqual(auto('9'))
  expect(stopExitOf([own], request, '-1')).toBeUndefined()
})
