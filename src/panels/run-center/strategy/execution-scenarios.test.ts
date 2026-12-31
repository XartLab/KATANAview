// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vite-plus/test'
import { estimateCost, validateCost, validationOrders, calibrateExecution, trialSeed } from './execution-scenarios'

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
  it('逐笔到齐后默认值回到训练样本，不被最先返回的极值或末段决定', () => {
    const history = rows.map((r, i) => ({ ...r, amount: i < 6 ? (i + 1) * 1000 : 90000 }))
    expect(trialSeed(history.slice(-1)).amount).toBe(90000)
    expect(trialSeed([...history].reverse()).amount).toBe(4000)
    expect(trialSeed(history.map((r, i) => (i < 6 ? r : { ...r, amount: 1 }))).amount).toBe(4000)
  })

  it('校准时长和参与率只看前段，后段骤降只改变留出覆盖', () => {
    const data = rows.map((r, i) => ({
      ...r,
      start: i * 3000,
      end: i * 3000 + (i < 3 ? 1000 : 2000),
      liquidity: i < 3 ? 20000 : 24000,
    }))
    const touching = calibrateExecution(
      data.map((row, i) => (i === 5 ? { ...row, end: data[6].start } : row)),
      10000,
      50,
    )
    expect(touching).toMatchObject({ issue: null, train: 5, test: 2 })
    const r = calibrateExecution(data, 10000, 50)
    if (r.issue) throw Error(r.issue)
    expect(r.rows[0].fit).toMatchObject({ seconds: 2, limit: 31.25, covered: 3, held: 0, bp: 7 })
    expect(r.rows[1].fit).toMatchObject({ seconds: 2, limit: 41.67, covered: 6, held: 2 })
    const changed = calibrateExecution(
      data.map((row, i) => (i < 6 ? row : { ...row, liquidity: 11000, fee: 70, slippage: 500 })),
      10000,
      50,
    )
    if (changed.issue) throw Error(changed.issue)
    expect(changed.rows[1].fit).toEqual({ ...r.rows[1].fit, held: 0 })
    const blocked = calibrateExecution(data, 10000, 1)
    if (blocked.issue) throw Error(blocked.issue)
    expect(blocked.rows.every((r) => r.fit === null)).toBe(true)
    expect(calibrateExecution(data, 10001, 50).issue).toBe('range')
    expect(
      calibrateExecution(
        data.map((o, i) => (i === 4 || i === 5 ? { ...o, end: data[6].start } : o)),
        10000,
        50,
      ).issue,
    ).toBe('thin')
    expect(calibrateExecution(data, 10000, NaN).issue).toBe('cap')
  })

  it('留出期逐笔核查保留原始委托、误差方向和训练样本，超范围归因不算入误差', () => {
    const data = rows.map((r, i) => ({ ...r, id: i, fee: i === 6 ? 1 : r.fee, amount: i === 7 ? 90000 : r.amount }))
    const test = validationOrders(data)
    expect(test[0]).toMatchObject({ observation: data[6], estimated: 7, actual: 3, error: -4, issue: null })
    expect(test[0].peers).toHaveLength(5)
    expect(test[0].peers.every((row) => row.id < 6)).toBe(true)
    expect(test[1]).toMatchObject({ observation: data[7], estimated: null, error: null, issue: 'range', peers: [] })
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
