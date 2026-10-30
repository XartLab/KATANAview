// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  ENGINE_ORDER_CHECKS,
  engineOrderAmendSchema,
  engineOrderCancelSchema,
  engineOrderSubmitSchema,
} from './engine-orders.ts'

const SUBMIT = {
  v: 2,
  type: 'order.submit',
  instance_id: 'trend-btc',
  client_order_id: 'c-1',
  instrument: 'SIM1USDT.P@sim',
  side: 'buy',
  order_type: 'limit',
  qty: '0.5',
  price: '100.5',
  reduce_only: false,
} as const

describe('引擎的下单意图帧（#1490）', () => {
  it('提交：形状对的收；多一个键、数量不是十进制、缺 reduce_only、帧名不对都拒', () => {
    expect(engineOrderSubmitSchema.safeParse(SUBMIT).success).toBe(true)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, extra: 1 }).success).toBe(false)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, qty: '1e3' }).success).toBe(false)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, qty: 0.5 }).success).toBe(false)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, price: '-1' }).success).toBe(false)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, reduce_only: undefined }).success).toBe(false)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, instance_id: '' }).success).toBe(false)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, type: 'order.amend' }).success).toBe(false)
    expect(engineOrderSubmitSchema.safeParse({ ...SUBMIT, order_type: 'iceberg' }).success).toBe(false)
  })

  it('改单、撤单：同样严格；改单可以只改一项', () => {
    const amend = { v: 2, type: 'order.amend', instance_id: 'a', client_order_id: 'c-1', qty: '1' }
    expect(engineOrderAmendSchema.safeParse(amend).success).toBe(true)
    expect(engineOrderAmendSchema.safeParse({ ...amend, reduce_only: true }).success).toBe(false)
    const cancel = { v: 2, type: 'order.cancel', instance_id: 'a', client_order_id: 'c-1' }
    expect(engineOrderCancelSchema.safeParse(cancel).success).toBe(true)
    expect(engineOrderCancelSchema.safeParse({ ...cancel, qty: '1' }).success).toBe(false)
    expect(engineOrderCancelSchema.safeParse({ ...cancel, instance_id: undefined }).success).toBe(false)
  })

  it('拒单的 check 有固定的几项', () => {
    expect(ENGINE_ORDER_CHECKS).toContain('max_position')
    expect(ENGINE_ORDER_CHECKS).toContain('max_order_notional')
    expect(ENGINE_ORDER_CHECKS).toContain('instance_state')
  })
})
