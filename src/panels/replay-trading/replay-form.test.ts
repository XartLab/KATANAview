// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { accountInput, accountNameOf } from './replay-form'

const context = {
  instrument: 'SIM1USDT-PERP.SIM',
  currency: 'USDT',
  kind: 'linear' as const,
  start: Date.UTC(2026, 0, 5, 10),
}

describe('回放交易开账户的表单', () => {
  it('默认：10 万初始资金，佣金按 OKX 永续吃单 0.05%，不滑点，限价触价不成交', () => {
    expect(accountInput({}, context)).toMatchObject({
      currency: 'USDT',
      instrument: 'SIM1USDT-PERP.SIM',
      initialCash: '100000',
      commissionRate: '0.0005',
      commissionPerUnit: '0',
      slippageTicks: 0,
      limitTouchFills: false,
    })
  })

  it('默认佣金按品种取：现货 OKX 吃单 0.10%，A 股用 A 股佣金；填了 0 就是 0', () => {
    expect(accountInput({}, { ...context, kind: 'spot' }).commissionRate).toBe('0.001')
    expect(accountInput({}, { ...context, kind: 'stock' }).commissionRate).toBe('0.00025')
    expect(accountInput({ commissionPercent: 0 }, context).commissionRate).toBe('0')
  })

  it('佣金按百分数填：0.04 是万四；初始资金 0 是不设', () => {
    const input = accountInput({ cash: 0, commissionPercent: 0.04, commissionPerUnit: 0.5 }, context)
    expect(input.commissionRate).toBe('0.0004')
    expect(input.commissionPerUnit).toBe('0.5')
    expect('initialCash' in input).toBe(false)
  })

  it('账户名带品种和起点', () => {
    expect(accountNameOf('SIM1USDT-PERP.SIM', context.start)).toMatch(/^回放 SIM1USDT\.P 2026-01-05 /)
  })
})
