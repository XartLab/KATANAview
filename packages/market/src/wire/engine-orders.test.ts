// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  ENGINE_ORDER_CHECKS,
  engineOrderAmendSchema,
  engineOrderCancelSchema,
  engineOrderFillSchema,
  engineOrderResumeSchema,
  engineOrderUpdateSchema,
  engineOrderSubmitSchema,
} from './engine-orders.ts'

const SUBMIT = {
  v: 2,
  type: 'order.submit',
  instance_id: 'trend-btc',
  client_order_id: 'c-1',
  instrument: 'SIM1USDT-PERP.SIM',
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

describe('服务发给引擎的更新帧（#1493）', () => {
  const UPDATE = {
    v: 2,
    type: 'order.update',
    client_order_id: 'c-1',
    venue_order_id: 'V-1',
    status: 'PARTIALLY_FILLED',
    filled_qty: '3',
    avg_px: '100',
    ts: 1_790_000_000_000,
  }
  const FILL = {
    v: 2,
    type: 'order.fill',
    client_order_id: 'c-1',
    venue_order_id: 'V-1',
    trade_id: 'T-1',
    last_qty: '3',
    last_px: '100',
    fee: '-0.01',
    fee_currency: 'USDT',
    liquidity: 'maker',
    ts: 1_790_000_000_000,
  }

  it('order.update：状态取 Nautilus 的名字；多键、未知状态、数量不是十进制、avg_px 缺都拒；avg_px 可以是 null', () => {
    expect(engineOrderUpdateSchema.safeParse(UPDATE).success).toBe(true)
    expect(engineOrderUpdateSchema.safeParse({ ...UPDATE, avg_px: null }).success).toBe(true)
    expect(engineOrderUpdateSchema.safeParse({ ...UPDATE, extra: 1 }).success).toBe(false)
    expect(engineOrderUpdateSchema.safeParse({ ...UPDATE, status: 'working' }).success).toBe(false)
    expect(engineOrderUpdateSchema.safeParse({ ...UPDATE, filled_qty: 3 }).success).toBe(false)
    expect(engineOrderUpdateSchema.safeParse({ ...UPDATE, avg_px: undefined }).success).toBe(false)
  })

  it('order.fill：费用可以是负的（返佣）；成交量必须是非负十进制；liquidity 只取 maker、taker、none', () => {
    expect(engineOrderFillSchema.safeParse(FILL).success).toBe(true)
    expect(engineOrderFillSchema.safeParse({ ...FILL, last_qty: '-3' }).success).toBe(false)
    expect(engineOrderFillSchema.safeParse({ ...FILL, liquidity: 'MAKER' }).success).toBe(false)
    expect(engineOrderFillSchema.safeParse({ ...FILL, trade_id: '' }).success).toBe(false)
    expect(engineOrderFillSchema.safeParse({ ...FILL, extra: 1 }).success).toBe(false)
  })

  it('order.resume：since 是非负整数', () => {
    expect(engineOrderResumeSchema.safeParse({ v: 2, type: 'order.resume', since: 0 }).success).toBe(true)
    expect(engineOrderResumeSchema.safeParse({ v: 2, type: 'order.resume', since: -1 }).success).toBe(false)
    expect(engineOrderResumeSchema.safeParse({ v: 2, type: 'order.resume' }).success).toBe(false)
  })
})
