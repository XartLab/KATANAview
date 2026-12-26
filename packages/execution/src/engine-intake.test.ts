// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { checkEngineOrder, type EngineCall, type EngineOrderFacts } from './engine-intake.ts'

const LIMITS = { maxPosition: '1', maxOrderNotional: '1000' }
const call = (patch: Partial<EngineCall> = {}): EngineCall => ({
  instance: 'trend-btc',
  state: 'running',
  limits: LIMITS,
  ...patch,
})
const facts = (patch: Partial<EngineOrderFacts> = {}): EngineOrderFacts => ({
  side: 'buy',
  qty: dec('0.5'),
  price: '100',
  contractSize: dec('1'),
  net: dec('0'),
  resting: dec('0'),
  ...patch,
})

describe('实例这一关（#1490）', () => {
  it('合规的开仓单放行', () => {
    expect(checkEngineOrder(call(), facts())).toBeNull()
  })

  it('成交后仓位绝对值超过最大仓位：拒，写明是最大仓位；挂着的同向单也算；卖出开空同样按绝对值', () => {
    expect(checkEngineOrder(call(), facts({ qty: dec('1.5'), price: '1' }))).toMatchObject({ rule: 'max_position' })
    expect(checkEngineOrder(call(), facts({ net: dec('0.6'), qty: dec('0.5'), price: '1' }))).toMatchObject({
      rule: 'max_position',
    })
    expect(checkEngineOrder(call(), facts({ resting: dec('0.6'), qty: dec('0.5'), price: '1' }))).toMatchObject({
      rule: 'max_position',
    })
    expect(checkEngineOrder(call(), facts({ side: 'sell', qty: dec('1.5'), price: '1' }))).toMatchObject({
      rule: 'max_position',
    })
    expect(checkEngineOrder(call(), facts({ qty: dec('1'), price: '1' }))).toBeNull()
  })

  it('单笔名义价值（数量乘价格乘合约乘数）超过上限：拒，写明是单笔名义；没有价格算不出也拒', () => {
    expect(checkEngineOrder(call(), facts({ qty: dec('0.5'), price: '2001' }))).toEqual({
      rule: 'max_order_notional',
      value: '1000.5',
      limit: '1000',
    })
    expect(checkEngineOrder(call(), facts({ qty: dec('0.5'), price: '100', contractSize: dec('100') }))).toMatchObject({
      rule: 'max_order_notional',
    })
    expect(checkEngineOrder(call(), facts({ price: null }))).toMatchObject({ rule: 'max_order_notional' })
  })

  it('实例不在 running：只放行减仓；加仓、开仓、反手都拒，原因写状态', () => {
    for (const state of ['paused', 'risk_paused', 'stopped', 'entries_stopped', 'error', 'no_account']) {
      expect(checkEngineOrder(call({ state }), facts())).toMatchObject({ rule: 'instance_state' })
      // 减仓照放：持仓 0.5，卖 0.3
      expect(checkEngineOrder(call({ state }), facts({ side: 'sell', qty: dec('0.3'), net: dec('0.5') }))).toBeNull()
      // 反手（卖 0.8 超过持仓 0.5）算加仓
      expect(
        checkEngineOrder(call({ state }), facts({ side: 'sell', qty: dec('0.8'), net: dec('0.5') })),
      ).toMatchObject({
        rule: 'instance_state',
      })
    }
    expect(checkEngineOrder(call({ state: 'risk_paused' }), facts())).toEqual({
      rule: 'instance_state',
      value: 'risk_paused',
      limit: null,
    })
  })

  it('减仓单永远放行，哪怕超过单笔名义或额度已经被超过；声明只减仓却会加仓的拒', () => {
    expect(
      checkEngineOrder(call(), facts({ side: 'sell', qty: dec('0.9'), price: '5000', net: dec('0.9') })),
    ).toBeNull()
    expect(checkEngineOrder(call({ reduceOnly: true }), facts())).toMatchObject({ rule: 'reduce_only' })
    expect(
      checkEngineOrder(call({ reduceOnly: true }), facts({ side: 'sell', qty: dec('0.3'), net: dec('0.5') })),
    ).toBeNull()
  })

  it('没设额度：只查状态', () => {
    expect(checkEngineOrder(call({ limits: null }), facts({ qty: dec('50'), price: '9999' }))).toBeNull()
    expect(checkEngineOrder(call({ limits: null, state: 'paused' }), facts())).toMatchObject({ rule: 'instance_state' })
  })
})
