// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Account } from '@katanaview/ledger'
import {
  breakevenPrice,
  draftFrom,
  protectAvailability,
  protectionReadback,
  protectionChange,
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

describe('OKX 持仓的入口与回读', () => {
  const okx = { ...account('sim'), external: { provider: 'okx' } } as never
  const tradable = { accountId: null, tradable: () => true }

  it('只开给 OKX 永续（单向与分腿），现货不开', () => {
    const perp = { ...leg, instrument: 'BTCUSDT-PERP.OKX' }
    expect(protectAvailability([perp], okx, tradable).ok).toBe(true)
    expect(protectAvailability([{ ...perp, leg: 'short' as never }], okx, tradable).ok).toBe(true)
    expect(protectAvailability([{ ...leg, instrument: 'BTCUSDT.OKX' }], okx, tradable).ok).toBe(false)
  })

  it('回读到交易所委托号之前不算挂上；被拒与回读不到带原因', () => {
    const order = (patch: object) =>
      ({
        id: 'o1',
        accountId: 'a',
        instrument: 'P',
        side: 'sell',
        type: 'stop',
        state: 'working',
        price: null,
        stopPrice: '90',
        exchangeOrderId: null,
        comment: '保护单：止损',
        ...patch,
      }) as never
    const read = (patch: object) =>
      protectionReadback(
        [order(patch)],
        new Map(),
        { accountId: 'a', instrument: 'P', side: 'sell' },
        { stopLoss: '90' },
      )[0]
    expect(read({})).toMatchObject({ state: 'pending' })
    expect(read({ exchangeOrderId: 'A1' })).toMatchObject({ state: 'done' })
    expect(read({ comment: '保护单：止损；回读不到' })).toMatchObject({ state: 'failed', why: '回读不到' })
    expect(read({ state: 'rejected', comment: 'OKX 拒绝：51000' })).toMatchObject({
      state: 'failed',
      why: 'OKX 拒绝：51000',
    })
  })
})
