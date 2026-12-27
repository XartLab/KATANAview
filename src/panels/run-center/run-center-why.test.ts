// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { decisionText, instanceNotes } from './run-center-model'

describe('为什么没下单', () => {
  it('复述引擎给的数', () => {
    const text = decisionText({ bar_ts: 0, reason: 'window_short', closes: 3, needed: 21 })
    expect(text).toBe('没下单：K 线不够，有 3 根收盘，要 21 根')
  })

  it('引擎的长小数只显示到 8 位', () => {
    const target_qty = '-20.4391974753503278447275046'
    expect(decisionText({ bar_ts: 0, reason: 'ordered', target_qty, position_qty: '20.43' })).toBe(
      '已下单（目标 -20.43919748，下单前 20.43）',
    )
  })

  it('还没评估过、不认得的原因', () => {
    expect(decisionText(null)).toBe('还没评估过 K 线')
    expect(decisionText({ bar_ts: 0, reason: 'new_code' })).toBe('new_code')
  })
})

describe('实例卡的止损', () => {
  const snapshot = (orders: object[], positions: object[]) =>
    ({ strategies: [{ strategyId: 'a', stopPrice: '90' }], orders, positions }) as unknown as EngineSnapshot
  const stop = { strategyId: 'a', role: 'stop', orderStatus: 'ACCEPTED', triggerPrice: '95', price: null }
  const held = { strategyId: 'a', quantity: '1' }

  it('只认场上挂着的止损单：计划里的 stop_price 不算', () => {
    expect(instanceNotes(snapshot([], []), 'a').stop).toBeNull()
    expect(instanceNotes(snapshot([stop], [held]), 'a').stop).toBe('止损价 95')
    expect(instanceNotes(snapshot([{ ...stop, orderStatus: 'CANCELED' }], []), 'a').stop).toBeNull()
  })

  it('发出去、交易所还没接单的，不说已经挂着', () => {
    const sent = { ...stop, orderStatus: 'SUBMITTED', venueOrderId: null }
    expect(instanceNotes(snapshot([sent], [held]), 'a').stop).toBe('止损已发出，等交易所确认')
  })

  it('有持仓没有止损单要明说', () => {
    expect(instanceNotes(snapshot([], [held]), 'a').stop).toBe('这笔持仓场上没有止损单')
  })
})
