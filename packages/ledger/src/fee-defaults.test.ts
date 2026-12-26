// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ASHARE_FEES, defaultReplayCommissionRate, OKX_REGULAR_FEES, okxFeeClass } from './fee-defaults.ts'

describe('手续费默认值（唯一一份）', () => {
  it('OKX 普通用户：现货 0.08% / 0.10%，永续 0.02% / 0.05%（挂单 / 吃单）', () => {
    expect(OKX_REGULAR_FEES).toEqual({
      spot: { maker: '0.0008', taker: '0.001' },
      perp: { maker: '0.0002', taker: '0.0005' },
    })
  })
  it('回放默认佣金按品种类型：现货吃单、永续吃单、A 股用 A 股佣金', () => {
    expect(defaultReplayCommissionRate('spot')).toBe('0.001')
    expect(defaultReplayCommissionRate('linear')).toBe('0.0005')
    expect(defaultReplayCommissionRate('inverse')).toBe('0.0005')
    expect(defaultReplayCommissionRate('stock')).toBe(ASHARE_FEES.commissionRate)
    expect(okxFeeClass('future')).toBe('perp')
  })
})
