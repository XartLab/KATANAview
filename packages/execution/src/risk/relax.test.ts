// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isLoosening, relaxPhase, relaxWindow } from './relax.ts'
import { COOLDOWN_MS, LIMIT_KINDS, PENDING_TTL_MS, type Limit } from './types.ts'

// 什么算放宽（决策记录 0021）：每个字段更大 = 更宽（日盈上限调高也是放宽：更晚才锁住自己），动作变弱、删除是放宽，新增不是。

const base = (extra: Partial<Limit> = {}): Limit => ({
  kind: 'dailyLoss',
  accountId: 'a',
  value: '100',
  action: 'lock',
  lossThreshold: null,
  ...extra,
})

describe('isLoosening', () => {
  it('新增不是放宽，删除是放宽', () => {
    expect(isLoosening(null, base())).toBe(false)
    expect(isLoosening(base(), null)).toBe(true)
  })

  it('每一种限额：上限调高是放宽，调低是收紧，不变不是放宽', () => {
    for (const kind of LIMIT_KINDS) {
      const old = base({
        kind,
        value: '10',
        action: 'reduceOnly',
        lossThreshold: kind === 'consecutiveLosses' ? '0' : null,
      })
      expect(isLoosening(old, { ...old, value: '10.5' }), kind).toBe(true)
      expect(isLoosening(old, { ...old, value: '9' }), kind).toBe(false)
      expect(isLoosening(old, { ...old }), kind).toBe(false)
    }
  })

  it('动作变弱是放宽：锁定 → 只许减仓 → 仅通知；变强是收紧', () => {
    expect(isLoosening(base({ action: 'lock' }), base({ action: 'reduceOnly' }))).toBe(true)
    expect(isLoosening(base({ action: 'reduceOnly' }), base({ action: 'notify' }))).toBe(true)
    expect(isLoosening(base({ action: 'lock' }), base({ action: 'notify' }))).toBe(true)
    expect(isLoosening(base({ action: 'notify' }), base({ action: 'lock' }))).toBe(false)
  })

  it('亏损阈值调高是放宽（更少的亏才算一次连亏）', () => {
    const old = base({ kind: 'consecutiveLosses', value: '3', lossThreshold: '10' })
    expect(isLoosening(old, { ...old, lossThreshold: '20' })).toBe(true)
    expect(isLoosening(old, { ...old, lossThreshold: '5' })).toBe(false)
    expect(isLoosening(old, { ...old, lossThreshold: null })).toBe(false)
  })

  it('一收一放：只要有一项放宽就算放宽（收紧值不能换冷却）', () => {
    expect(isLoosening(base({ value: '100', action: 'reduceOnly' }), base({ value: '50', action: 'notify' }))).toBe(
      true,
    )
    expect(isLoosening(base({ value: '100', action: 'notify' }), base({ value: '200', action: 'lock' }))).toBe(true)
  })

  it('数字比较不看写法：100 和 100.0 一样', () => {
    expect(isLoosening(base({ value: '100' }), base({ value: '100.0' }))).toBe(false)
  })
})

describe('放宽的时间窗（限额与实例额度共用）', () => {
  it('冷却中、可确认、已作废三段，边界在 confirmableAt 与 expiresAt', () => {
    const window = relaxWindow(1000)
    expect(window).toEqual({ confirmableAt: 1000 + COOLDOWN_MS, expiresAt: 1000 + PENDING_TTL_MS })
    expect(relaxPhase(window, 1000)).toBe('cooling')
    expect(relaxPhase(window, window.confirmableAt - 1)).toBe('cooling')
    expect(relaxPhase(window, window.confirmableAt)).toBe('confirmable')
    expect(relaxPhase(window, window.expiresAt - 1)).toBe('confirmable')
    expect(relaxPhase(window, window.expiresAt)).toBe('expired')
  })
})
