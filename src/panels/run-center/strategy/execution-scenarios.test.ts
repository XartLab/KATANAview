// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vite-plus/test'
import { estimateCost, validateCost } from './execution-scenarios'

const rows = Array.from({ length: 8 }, (_, i) => ({
  start: i * 2000,
  end: i * 2000 + 1000,
  amount: 10000,
  liquidity: 40000,
  slippage: 2,
  fee: 5,
}))

describe('交易前试算', () => {
  it('同档滑点加实付费用，容量由参与上限和时间共同约束', () => {
    expect(estimateCost(rows, 10000, 1, 25)).toMatchObject({
      capacity: 10000,
      participation: 25,
      covered: 8,
      estimate: { slippage: 2, fee: 5, cost: 7, bp: 7 },
    })
    expect(estimateCost(rows, 10000, 1, 20)).toMatchObject({ capacity: 8000, covered: 0, issue: 'cap', estimate: null })
    expect(estimateCost(rows, 10000, 2, 20)).toMatchObject({
      capacity: 16000,
      covered: 8,
      issue: 'range',
      estimate: null,
    })
    expect(estimateCost(rows, 100000, 1, 100)?.estimate).toBeNull()
    expect(estimateCost(rows.slice(0, 4), 10000, 1, 50)?.issue).toBe('thin')
    expect(estimateCost(rows, 10000, 0, 100)).toBeNull()
    expect(estimateCost(rows, 10000, 1, 101)).toBeNull()
  })
  it('末段费用变化要反映在误差里，重叠或越界样本不泄漏', () => {
    const changed = rows.map((o, i) => (i > 5 ? { ...o, fee: 8 } : o))
    expect(validateCost(changed)).toEqual({ held: 2, used: 2, mae: 3 })
    expect(validateCost(changed.map((o, i) => (i === 6 ? { ...o, amount: 80000 } : o)))).toEqual({
      held: 2,
      used: 1,
      mae: 3,
    })
    expect(validateCost(changed.map((o, i) => (i === 4 || i === 5 ? { ...o, end: 12000 } : o)))).toEqual({
      held: 2,
      used: 0,
      mae: null,
    })
  })
})
