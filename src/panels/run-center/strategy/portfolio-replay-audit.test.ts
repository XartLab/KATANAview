// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { freezeAllocation, capacityProfile, replayEvents, type ReplayInputs } from './portfolio-replay-audit'

function scenario(): ReplayInputs {
  const periods = Array.from({ length: 40 }, (_, i) => ({ start: i, end: i + 1 }))
  return {
    target: { id: 'pair', updatedAt: 7 },
    symbols: ['A', 'B'],
    assets: [
      { current: 0.5, goal: 0.5, locked: false },
      { current: 0, goal: 0, locked: false },
    ],
    rules: { feeBp: 0, risk: 1, limit: 1, turnover: 2 },
    capital: 100,
    adjusted: false,
    currency: 'CNY',
    periods,
    series: [
      periods.map((_, i) => (i < 28 ? (i % 2 ? 0.02 : -0.02) : i === 29 ? -0.1 : 0)),
      periods.map((_, i) => (i === 29 ? 0.1 : 0)),
    ],
    capacity: { participation: 100, flow: periods.slice(28).map(() => [55, 100000]) },
  }
}

it('固定训练边界与版本，后续行情、参数变动不能重写冻结的逐事件净值', () => {
  const inputs = scenario()
  inputs.rules.feeBp = 1
  inputs.capacity!.impactBp = 5
  const fixed = freezeAllocation(inputs)!
  expect(fixed.cutoff).toBe(28)
  inputs.series[1][29] = -0.99
  const changed = freezeAllocation(inputs)!
  expect(changed.version).toEqual(fixed.version)
  expect(changed.weights).toEqual(fixed.weights)
  expect(changed.baseline.change).not.toEqual(fixed.baseline.change)
  inputs.capacity!.flow[0][0] = 0
  inputs.rules.feeBp = 100
  expect(freezeAllocation(inputs)!.version).not.toEqual(fixed.version)
  expect(fixed.run(100)).toEqual(fixed.baseline)
  const events = replayEvents(fixed.baseline, fixed.initial)!
  expect(events.slice(0, 4).map((e) => e.kind)).toEqual(['mark', 'sell', 'buy', 'close'])
  for (const [i, e] of events.entries()) {
    expect(e.nav).toBeCloseTo(e.market + e.cash, 9)
    if (e.kind === 'sell' || e.kind === 'buy') {
      expect(e.nav).toBeCloseTo(events[i - 1].nav - e.commission - e.impact, 9)
      expect(e.cash).toBeCloseTo(events[i - 1].cash - e.trade - e.commission - e.impact, 9)
    }
    if (e.kind === 'close') expect(e.nav).toBeCloseTo(fixed.baseline.path[e.day].closing, 9)
  }
  fixed.baseline.path[0].cash += 1
  expect(replayEvents(fixed.baseline, fixed.initial)).toBeNull()
})

it('同一版本跨七档本金重放，逐日成交约束使净盈亏在 220 附近反转，限制品种为 A', () => {
  const input = scenario()
  // 一半闲钱可用于买 B，本金 500 时净收益为 250×10% − 195×10%。
  const freeCash = capacityProfile(freezeAllocation(input)!)!
  expect(freeCash.rows[2].net).toBeCloseTo(5.5)
  expect(freeCash.crossings).toEqual([])
  // 锁住另外一半仓位，B 只能买入本日卖出 A 得到的 55。195×(-10%) + 55×10% = -14。
  input.symbols.push('C')
  input.assets.push({ current: 0.5, goal: 0.5, locked: true })
  input.series.push(input.periods.map(() => 0))
  input.capacity!.flow.forEach((row) => row.push(100000))
  const result = capacityProfile(freezeAllocation(input)!)!
  expect(result.rows).toHaveLength(7)
  expect(result.rows[0].net).toBeCloseTo(5)
  expect(result.rows[2].net).toBeCloseTo(-14)
  expect(result.rows[2].instrument).toBe('A')
  expect(result.crossings).toHaveLength(1)
  expect(result.crossings[0].estimate).toBeCloseTo(220, 1)
  input.capacity!.flow.forEach((row) => {
    row[0] = 100000
  })
  expect(capacityProfile(freezeAllocation(input)!)?.crossings).toEqual([])
  delete input.capacity
  expect(capacityProfile(freezeAllocation(input)!)).toBeNull()
})
