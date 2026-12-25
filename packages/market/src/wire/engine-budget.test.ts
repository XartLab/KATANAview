// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  addDecimal,
  applyBudgetChange,
  compareDecimal,
  confirmBudgetChange,
  createPnlMeter,
  instanceBudgetSchema,
  isLooseningBudget,
  settleBudget,
  stepDrawdown,
  subtractDecimal,
  type BudgetRecord,
  type InstanceBudget,
  type RelaxRules,
} from './engine-budget.ts'

const BUDGET: InstanceBudget = { maxPosition: '1', maxOrderNotional: '1000', drawdownStop: '100' }
const COOLDOWN = 24 * 3600_000
const TTL = 7 * COOLDOWN
// 这里的规则是测试用的替身；真入口用 execution 的 relaxWindow、relaxPhase（服务的测试里对着真的验）
const RULES: RelaxRules = {
  span: (now) => ({ confirmableAt: now + COOLDOWN, expiresAt: now + TTL }),
  phase: (span, now) => (span.expiresAt <= now ? 'expired' : now < span.confirmableAt ? 'cooling' : 'confirmable'),
}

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

describe('改额度（照 0021：收紧立刻生效，放宽冷却后再确认，过期作废）', () => {
  const none = { budget: null, pending: null }
  const loose = (record = { budget: BUDGET, pending: null } as BudgetRecord, at = 1000, extra = { maxPosition: '2' }) =>
    applyBudgetChange(record, { ...BUDGET, ...extra }, at, RULES)

  it('第一次设：立刻生效', () => {
    expect(applyBudgetChange(none, BUDGET, 1000, RULES)).toMatchObject({
      ok: true,
      effect: 'applied',
      record: { budget: BUDGET, pending: null },
    })
  })

  it('收紧（有降没升）立刻生效', () => {
    const result = applyBudgetChange({ budget: BUDGET, pending: null }, { ...BUDGET, drawdownStop: '50' }, 1000, RULES)
    expect(result).toMatchObject({ ok: true, effect: 'applied', record: { budget: { drawdownStop: '50' } } })
    expect(isLooseningBudget(BUDGET, { ...BUDGET, maxPosition: '0.5', maxOrderNotional: '500' })).toBe(false)
  })

  it('放宽（任何一项调高，哪怕别的项收紧了）进待生效：旧额度继续管用，到点也不自动换', () => {
    const mixed = { ...BUDGET, maxPosition: '2', drawdownStop: '50' }
    expect(isLooseningBudget(BUDGET, mixed)).toBe(true)
    const result = applyBudgetChange({ budget: BUDGET, pending: null }, mixed, 1000, RULES)
    expect(result).toMatchObject({
      ok: true,
      effect: 'pending',
      pending: { budget: mixed, confirmableAt: 1000 + COOLDOWN, expiresAt: 1000 + TTL },
    })
    if (!result.ok) throw new Error('unreachable')
    expect(result.record.budget).toEqual(BUDGET)
    expect(settleBudget(result.record, 1000 + COOLDOWN + 5, RULES)).toEqual(result.record)
  })

  it('确认：冷却没到拒；到点换上；过 7 天作废（连确认也不行）；没有待生效的拒', () => {
    const result = loose()
    if (!result.ok) throw new Error('unreachable')
    expect(confirmBudgetChange(result.record, 1000 + COOLDOWN - 1, RULES)).toMatchObject({
      ok: false,
      message: expect.stringContaining('cooldown'),
    })
    expect(confirmBudgetChange(result.record, 1000 + COOLDOWN, RULES)).toEqual({
      ok: true,
      record: { budget: { ...BUDGET, maxPosition: '2' }, pending: null },
    })
    expect(confirmBudgetChange(result.record, 1000 + TTL, RULES)).toMatchObject({
      ok: false,
      message: expect.stringContaining('expired'),
    })
    expect(settleBudget(result.record, 1000 + TTL, RULES)).toEqual({ budget: BUDGET, pending: null })
    expect(confirmBudgetChange({ budget: BUDGET, pending: null }, 5, RULES).ok).toBe(false)
  })

  it('收紧时待生效的放宽作废；再放宽一次，旧的作废、冷却重新计时；一样的不算改动', () => {
    const first = loose()
    if (!first.ok) throw new Error('unreachable')
    const tighten = applyBudgetChange(first.record, { ...BUDGET, maxPosition: '0.5' }, 2000, RULES)
    expect(tighten).toMatchObject({ ok: true, effect: 'applied', record: { pending: null } })
    const again = loose(first.record, 5000, { maxPosition: '3' })
    expect(again).toMatchObject({ ok: true, effect: 'pending', pending: { confirmableAt: 5000 + COOLDOWN } })
    expect(loose({ budget: BUDGET, pending: null }, 1, { maxPosition: '1.0' }).ok).toBe(false)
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

  describe('实例的累计盈亏', () => {
    const position = (pnl: string, patch = {}) => ({
      strategyId: 'a',
      instrumentId: 'BTC',
      positionSide: 'LONG',
      quantity: '2',
      realizedPnl: '-1',
      unrealizedPnl: pnl,
      tsOpened: 1,
      ...patch,
    })
    const fill = (tradeId: string, orderSide: string, patch = {}) => ({
      strategyId: 'a',
      instrumentId: 'BTC',
      tradeId,
      orderSide,
      lastQty: '2',
      commission: '1',
      ...patch,
    })

    it('没平的仓位：名下各笔的已实现加浮动，没写的当 0，别的实例不算', () => {
      const meter = createPnlMeter('a')
      const positions = [
        position('23.1', { realizedPnl: '-0.336105' }),
        position('-3', { instrumentId: 'ETH', realizedPnl: null }),
        position('100', { strategyId: 'b' }),
      ]
      expect(meter({ positions, fills: [] })).toBe('19.763895')
      expect(createPnlMeter('nobody')({ positions, fills: [] })).toBe('0')
    })

    it('平掉以后从帧里消失：盈亏留着，减去平仓手续费；再开一笔接着加', () => {
      const meter = createPnlMeter('a')
      const open = fill('1', 'BUY')
      const close = fill('2', 'SELL')
      expect(meter({ positions: [position('-10')], fills: [open] })).toBe('-11')
      expect(meter({ positions: [], fills: [open, close] })).toBe('-12')
      expect(meter({ positions: [], fills: [open, close] })).toBe('-12')
      const again = fill('3', 'BUY')
      expect(meter({ positions: [position('-4', { tsOpened: 2 })], fills: [open, close, again] })).toBe('-17')
    })

    it('一帧之内反手：旧仓结掉，反手开仓那笔的手续费在新仓里，不重复减', () => {
      const meter = createPnlMeter('a')
      const open = fill('1', 'BUY')
      meter({ positions: [position('-10')], fills: [open] })
      const flipped = [open, fill('2', 'SELL'), fill('3', 'SELL')]
      expect(meter({ positions: [position('0', { positionSide: 'SHORT', tsOpened: 2 })], fills: flipped })).toBe('-13')
    })

    it('引擎重启：恢复前仓位空一会儿、恢复后换了开仓时刻，同一个仓位不算两遍', () => {
      const meter = createPnlMeter('a')
      const open = fill('1', 'BUY')
      meter({ positions: [position('-10')], fills: [open] })
      expect(meter({ positions: [], fills: [] })).toBe('-11')
      expect(meter({ positions: [position('-12')], fills: [open] })).toBe('-13')
      expect(meter({ positions: [position('-12', { tsOpened: 9 })], fills: [open] })).toBe('-13')
    })
  })
})
