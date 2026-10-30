// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  addDecimal,
  applyBudgetChange,
  compareDecimal,
  instanceBudgetSchema,
  instancePnl,
  isLooseningBudget,
  settleBudget,
  stepDrawdown,
  subtractDecimal,
  type InstanceBudget,
} from './engine-budget.ts'

const BUDGET: InstanceBudget = { maxPosition: '1', maxOrderNotional: '1000', drawdownStop: '100' }
const COOLDOWN = 24 * 3600_000

describe('额度的形状', () => {
  it('三项都是正的十进制字符串，多一个键、负数、0、不是数都拒', () => {
    expect(instanceBudgetSchema.safeParse(BUDGET).success).toBe(true)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, extra: '1' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxPosition: '0' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxPosition: '0.0' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, drawdownStop: '-5' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxOrderNotional: '1e3' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxOrderNotional: 1000 }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ maxPosition: '1' }).success).toBe(false)
  })
})

describe('十进制', () => {
  it('比较、加、减不经浮点', () => {
    expect(compareDecimal('0.1', '0.10')).toBe(0)
    expect(compareDecimal('-0.5', '0.1')).toBe(-1)
    expect(compareDecimal('10', '9.99')).toBe(1)
    expect(addDecimal('0.1', '0.2')).toBe('0.3')
    expect(subtractDecimal('1', '1.25')).toBe('-0.25')
    expect(subtractDecimal('-0.336105', '23.1')).toBe('-23.436105')
    expect(addDecimal('5', '-5')).toBe('0')
  })
})

describe('改额度（收紧立刻生效，放宽进冷却）', () => {
  it('第一次设：立刻生效', () => {
    const result = applyBudgetChange({ budget: null, pending: null }, BUDGET, 1000, COOLDOWN)
    expect(result).toMatchObject({ ok: true, effect: 'applied', record: { budget: BUDGET, pending: null } })
  })

  it('收紧（有降没升）立刻生效', () => {
    const result = applyBudgetChange(
      { budget: BUDGET, pending: null },
      { ...BUDGET, drawdownStop: '50' },
      1000,
      COOLDOWN,
    )
    expect(result).toMatchObject({ ok: true, effect: 'applied', record: { budget: { drawdownStop: '50' } } })
    expect(isLooseningBudget(BUDGET, { ...BUDGET, maxPosition: '0.5', maxOrderNotional: '500' })).toBe(false)
  })

  it('放宽（任何一项调高，哪怕别的项收紧了）进冷却：旧额度继续管用，到点才换', () => {
    const mixed = { ...BUDGET, maxPosition: '2', drawdownStop: '50' }
    expect(isLooseningBudget(BUDGET, mixed)).toBe(true)
    const result = applyBudgetChange({ budget: BUDGET, pending: null }, mixed, 1000, COOLDOWN)
    expect(result).toMatchObject({ ok: true, effect: 'pending', effectiveAt: 1000 + COOLDOWN })
    if (!result.ok) throw new Error('unreachable')
    expect(result.record.budget).toEqual(BUDGET)
    expect(settleBudget(result.record, 1000 + COOLDOWN - 1).budget).toEqual(BUDGET)
    expect(settleBudget(result.record, 1000 + COOLDOWN)).toEqual({ budget: mixed, pending: null })
  })

  it('收紧时待生效的放宽作废；再放宽一次，旧的作废、冷却重新计时；一样的不算改动', () => {
    const loosen = applyBudgetChange({ budget: BUDGET, pending: null }, { ...BUDGET, maxPosition: '2' }, 1000, COOLDOWN)
    if (!loosen.ok) throw new Error('unreachable')
    const tighten = applyBudgetChange(loosen.record, { ...BUDGET, maxPosition: '0.5' }, 2000, COOLDOWN)
    expect(tighten).toMatchObject({ ok: true, effect: 'applied', record: { pending: null } })
    const again = applyBudgetChange(loosen.record, { ...BUDGET, maxPosition: '3' }, 5000, COOLDOWN)
    expect(again).toMatchObject({ ok: true, effect: 'pending', effectiveAt: 5000 + COOLDOWN })
    expect(
      applyBudgetChange({ budget: BUDGET, pending: null }, { ...BUDGET, maxPosition: '1.0' }, 1, COOLDOWN).ok,
    ).toBe(false)
  })

  it('到点的放宽先换上，再按新额度判断这次是收紧还是放宽', () => {
    const loosen = applyBudgetChange({ budget: BUDGET, pending: null }, { ...BUDGET, maxPosition: '2' }, 0, COOLDOWN)
    if (!loosen.ok) throw new Error('unreachable')
    const later = applyBudgetChange(loosen.record, { ...BUDGET, maxPosition: '1.5' }, COOLDOWN + 1, COOLDOWN)
    expect(later).toMatchObject({
      ok: true,
      effect: 'applied',
      record: { budget: { maxPosition: '1.5' }, pending: null },
    })
  })
})

describe('回撤', () => {
  it('高点减当前盈亏；创新高就抬高点；低于高点才有回撤', () => {
    let step = stepDrawdown(null, '0')
    expect(step.drawdown).toBe('0')
    step = stepDrawdown(step.track, '40')
    expect(step).toMatchObject({ track: { peak: '40' }, drawdown: '0' })
    step = stepDrawdown(step.track, '-80')
    expect(step).toMatchObject({ track: { peak: '40' }, drawdown: '120' })
    step = stepDrawdown(step.track, '10')
    expect(step.drawdown).toBe('30')
  })

  it('实例的盈亏是它名下持仓的已实现加浮动', () => {
    const positions = [
      { strategyId: 'a', realizedPnl: '-0.336105', unrealizedPnl: '23.1' },
      { strategyId: 'a', realizedPnl: null, unrealizedPnl: '-3' },
      { strategyId: 'b', realizedPnl: '100', unrealizedPnl: '100' },
    ]
    expect(instancePnl(positions, 'a')).toBe('19.763895')
    expect(instancePnl(positions, 'nobody')).toBe('0')
  })
})
