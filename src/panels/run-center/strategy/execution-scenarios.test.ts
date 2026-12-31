// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vite-plus/test'
import type { Trade } from '@katanaview/chart'
import type { CostFill } from './execution-cost'
import {
  observedRates,
  scenarioRates,
  estimateCost,
  validateCost,
  validationOrders,
  calibrateExecution,
  trialSeed,
} from './execution-scenarios'

const rows = Array.from({ length: 8 }, (_, i) => ({
  start: i * 2000,
  end: i * 2000 + 1000,
  amount: 10000,
  liquidity: 40000,
  slippage: 2,
  fee: 5,
}))

describe('交易前试算', () => {
  it('逐笔拆解使用限价内 VWAP 与同一成交号的前后盘口，按买卖方向还原滑点', () => {
    const quote = (bid: number) => ({ bid, ask: bid + 2, bidSize: 20, askSize: 30 })
    const trade: Trade = {
      id: 'own',
      price: 100,
      amount: 100,
      side: 'buy',
      time: 20,
      before: quote(97),
      after: quote(98),
    }
    const fill: CostFill = {
      key: 'a',
      order: 'order',
      instrument: 'symbol',
      tradeId: 'own',
      time: 20,
      side: 'buy',
      price: '100',
      qty: '100',
      bench: null,
      fees: [],
      spec: { kind: 'stock', contractSize: '1', quote: 'CNY' },
    }
    const matches = new Map([[trade.id, trade]])
    const buy = observedRates([fill], matches, '9900', '100')!
    expect(buy.timing).toBeCloseTo(-10000 / 99)
    expect(buy.impact).toBeCloseTo(10000 / 99)
    expect(buy.spread).toBeCloseTo(10000 / 99)
    expect(buy.timing + buy.impact + buy.spread).toBeCloseTo(10000 / 99)
    const sell = observedRates([{ ...fill, side: 'sell' }], matches, '9900', '-100')!
    expect(sell).toEqual({ timing: -buy.timing, impact: -buy.impact, spread: -buy.spread })
    expect(observedRates([fill], new Map([['own', null]]), '9900', '100')).toBeNull()
    expect(observedRates([fill], new Map([['own', { ...trade, time: 19 }]]), '9900', '100')).toBeNull()
    expect(observedRates([fill], new Map([['own', { ...trade, before: undefined }]]), '9900', '100')).toBeNull()
    expect(observedRates([fill, { ...fill, tradeId: 'unknown' }], matches, '19800', '200')).toBeNull()
  })

  it('按规模、时长和参与率选相近单，用同组分项和实付费率计算历史对照，默认中位数不变', () => {
    const history = Array.from({ length: 10 }, (_, i) => {
      const fast = i < 5
      return {
        start: i * 3000,
        end: i * 3000 + (fast ? 1000 : 2000),
        amount: 10000,
        liquidity: fast ? 40000 : 80000,
        slippage: fast ? 8 : 5,
        fee: fast ? 1 : 2,
        parts: { spread: 2, timing: fast ? 1 : 2, impact: fast ? 5 : 1 },
      }
    })
    const fast = estimateCost(history, 10000, 1, 25)!
    const slow = estimateCost(history, 10000, 2, 25)!
    expect(fast.participation).toBe(25)
    expect(slow.participation).toBe(12.5)
    expect(scenarioRates(fast.estimate!.peers, 10000)).toMatchObject({
      spread: 2,
      timing: 1,
      impact: 5,
      fee: 1,
      bp: 9,
      cost: 9,
      covered: 5,
    })
    expect(scenarioRates(slow.estimate!.peers, 10000)).toMatchObject({
      spread: 2,
      timing: 2,
      impact: 1,
      fee: 2,
      bp: 7,
      cost: 7,
      covered: 5,
    })
    expect(scenarioRates(slow.estimate!.peers, 10000, { impact: 0, fee: -1 })).toMatchObject({
      impact: 0,
      fee: -1,
      bp: 3,
      cost: 3,
    })
    expect(slow.estimate?.bp).toBe(7)
    expect(estimateCost(history, 10000, 1, 12.5)?.estimate).toBeNull()
  })

  it('缺盘口不估价差时机冲击，手续费按每单名义额归一；只有明确假设才补齐', () => {
    const peers = rows.slice(0, 5).map((row, i) => ({
      ...row,
      amount: i === 0 ? 20000 : 10000,
      fee: i === 0 ? 10 : 5,
      parts: i === 0 ? null : { spread: 1, timing: 0, impact: 1 },
    }))
    expect(scenarioRates(peers, 15000)).toEqual({
      covered: 4,
      spread: null,
      timing: null,
      impact: null,
      fee: 5,
      bp: null,
      cost: null,
    })
    expect(scenarioRates(peers, 15000, { spread: 1, timing: 0, impact: 2 })).toMatchObject({
      covered: 4,
      bp: 8,
      cost: 12,
    })
    expect(scenarioRates(peers, 15000, { spread: 1, timing: NaN, impact: 2 })?.bp).toBeNull()
    expect(scenarioRates(peers.slice(1), 15000, { spread: 1, timing: 0, impact: 2 })).toBeNull()
  })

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

  it('同一参与上限和覆盖目标下可按训练期含费损耗选时长，留出期费率不改变选择', () => {
    const samples = Array.from({ length: 16 }, (_, i) => {
      const slow = i % 2 === 1
      return {
        start: i * 3000,
        end: i * 3000 + (slow ? 2000 : 1000),
        amount: 10000,
        liquidity: slow ? 80000 : 40000,
        slippage: slow ? 1 : 12,
        fee: 2,
      }
    })
    const quick = calibrateExecution(samples, 10000, 30)
    const cheap = calibrateExecution(samples, 10000, 30, 'cost')
    const changed = calibrateExecution(
      samples.map((o, i) => (i < 12 ? o : { ...o, fee: 999 })),
      10000,
      30,
      'cost',
    )
    if (quick.issue || cheap.issue || changed.issue) throw Error('missing')
    expect(quick.rows[0].fit).toMatchObject({ seconds: 1, limit: 25, bp: 14 })
    expect(cheap.rows[0].fit).toMatchObject({ seconds: 2, limit: 12.5, bp: 3, p90: 3 })
    expect(changed.rows).toEqual(cheap.rows)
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
