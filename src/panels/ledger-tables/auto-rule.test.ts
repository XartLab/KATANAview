// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isAutoRule, nextMove, resolveRule } from './auto-rule'

describe('金额换跳数（ATAS 官方例子：2 手、每跳 12.5，止损 100 = 4 跳）', () => {
  it('按整个仓位算，向下取整', () => {
    expect(resolveRule({ trailing: { unit: 'money', distance: '100', step: '60' } }, '2', '12.5')).toEqual({
      trailing: { unit: 'ticks', distance: '4', step: '2' },
    })
  })
  it('没有数量，或不够一跳：不给规则，不悄悄丢掉', () => {
    const rule = { breakeven: { unit: 'money', after: '10', offset: '0' } } as const
    expect(resolveRule(rule, '', '0.1')).toBeNull()
    expect(resolveRule(rule, '1000', '0.1')).toBeNull()
    expect(resolveRule(rule, '-10', '0.1')).toEqual({ breakeven: { unit: 'ticks', after: '10', offset: '0' } })
  })
  it('偏移不小于触发、空着没填的不收', () => {
    expect(resolveRule({ breakeven: { unit: 'ticks', after: '5', offset: '5' } }, '1', '1')).toBeNull()
    expect(resolveRule({ trailing: { unit: 'ticks', distance: '', step: '' } }, '1', '1')).toBeNull()
    expect(isAutoRule({ trailing: { unit: 'money', distance: '50', step: '10' } })).toBe(true)
    expect(isAutoRule({ trailing: { unit: 'lots', distance: '50', step: '10' } })).toBe(false)
  })
})

describe('下一次移动（ATAS 官方例子：开仓 100、止损 93、每走 10 移 5）', () => {
  const auto = { trailing: { unit: 'ticks', distance: '10', step: '5' } } as const
  it('做多到 110 移到 98；走过一次后是 120 移到 103', () => {
    const base = { cost: '100', tick: '1', long: true }
    expect(nextMove({ auto }, { ...base, stop: '93', last: '100' })).toEqual({ at: '110', stop: '98' })
    const running = { auto, trailFrom: { price: '100', stop: '93' } }
    expect(nextMove(running, { ...base, stop: '98', last: '112' })).toEqual({ at: '120', stop: '103' })
  })
  it('已有浮盈才开：走完的格子不再算一遍', () => {
    expect(nextMove({ auto }, { cost: '100', tick: '1', long: true, stop: '93', last: '134' })).toEqual({
      at: '140',
      stop: '98',
    })
  })
  it('做空反过来', () => {
    expect(nextMove({ auto }, { cost: '100', tick: '1', long: false, stop: '107', last: '100' })).toEqual({
      at: '90',
      stop: '102',
    })
  })
  it('均价不在价位上：写行情走得到的那一跳，做多往上、做空往下', () => {
    const only = { trailing: { unit: 'ticks', distance: '10', step: '5' } } as const
    const next = (long: boolean, stop: string) =>
      nextMove({ auto: only }, { cost: '100.4', tick: '1', long, stop, last: '100.4' })?.at
    expect([next(true, '93'), next(false, '107')]).toEqual(['111', '90'])
  })
  it('保本先到就先写保本', () => {
    expect(
      nextMove(
        { auto: { ...auto, breakeven: { unit: 'ticks', after: '6', offset: '1' } } },
        { cost: '100', tick: '1', long: true, stop: '93', last: null },
      ),
    ).toEqual({ at: '106', stop: '101' })
  })
})
