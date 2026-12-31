// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { dec, ZERO } from '@katanaview/ledger'
import { engineSnapshotSchema } from '@katanaview/market/wire/engine'
import { createAlgorithmExecution } from './algorithm-execution.ts'
import { bridgeFrame } from './fake-engine.ts'

const time = Date.UTC(2026, 11, 30, 9, 14)
const account = 'SIM-PORTFOLIO'

it('模拟执行按阶段启动，改量只影响未发片，迟到回报保留原版本，重放同一快照不多算成交', () => {
  const advance = createAlgorithmExecution(time, account)
  const planned = advance('planned')
  expect(planned.fills).toHaveLength(0)
  expect(planned.position).toBeNull()
  expect(planned.forecast.qty).toBe('6')
  expect(Object.isFrozen(planned.forecast)).toBe(true)
  expect(planned.forecast.at).toBeLessThan(planned.orders[0].ts_submitted)
  const paused = advance('paused')
  expect(paused.plan.events.map((e) => e.kind)).toEqual(['pause'])
  expect(paused.filled).toBe('2')
  const active = advance('working')
  expect(active.plan.versions.map((v) => v.total_qty)).toEqual(['6', '8'])
  expect(active.plan.events.map((e) => e.kind)).toEqual(['pause', 'resume'])
  expect(active.filled).toBe('5')
  expect(active.fills.at(-1)?.plan_version).toBe(1)
  expect(active.late).toBe(1)
  expect(active.duplicates).toBe(1)
  const done = advance()
  expect(done.forecast).toBe(planned.forecast)
  expect(paused.plan.versions).toHaveLength(1)
  expect(done.orders.map((o) => o.quantity)).toEqual(['8', '2', '3', '3'])
  expect(done.orders.map((o) => o.plan_version)).toEqual([2, 1, 2, 2])
  expect(done.orders[2].pre_trade.qty).toBe('6')
  expect(done.orders[1].price).toBe(planned.forecast.limit)
  expect(done.orders[2].price).not.toBe(planned.forecast.limit)
  expect(done.orders[0].price).toBe(done.orders[2].price)
  expect(done.orders[2].pre_trade.at).toBeLessThan(done.orders[2].ts_submitted)
  expect(done.position?.quantity).toBe('8')
  expect(advance()).toEqual(done)
  expect(() => advance('paused')).toThrow()
})

it('真实模拟队列回报通过引擎快照：限价、费率、均价、母子单和逐笔成交金额逐项守恒', () => {
  const frame = createAlgorithmExecution(time, account)()
  const snapshot = engineSnapshotSchema.parse(
    bridgeFrame({ orders: frame.orders, fills: frame.fills, positions: [frame.position] }),
  )
  const [parent, ...children] = snapshot.orders
  expect(parent.executionPlan?.account).toBe(account)
  expect(parent.executionPlan?.asOf).toBe(time)
  expect(parent.executionPlan?.duplicateCount).toBe(1)
  expect(parent.preTrade?.mid).toBe(frame.forecast.mid)
  expect(new Set(snapshot.fills.map((fill) => fill.tradeId)).size).toBe(snapshot.fills.length)
  const amount = snapshot.fills.reduce((sum, f) => sum.plus(dec(f.lastQty).times(f.lastPx)), ZERO)
  expect(amount.div(parent.filledQty).toFixed()).toBe(parent.avgPx)
  expect(amount.times('0.0005').toFixed()).toBe(frame.fee)
  for (const child of children) {
    expect(child.parentClientId).toBe(parent.clientOrderId)
    expect(child.preTrade?.version).toBe(child.planVersion)
    const fills = snapshot.fills.filter((f) => f.clientOrderId === child.clientOrderId)
    expect(fills.reduce((sum, f) => sum.plus(f.lastQty), ZERO).toFixed()).toBe(child.quantity)
    for (const fill of fills) {
      expect(fill.planVersion).toBe(child.planVersion)
      expect(fill.tsEvent!).toBeGreaterThan(child.ackAt!)
      expect(fill.receivedAt!).toBeGreaterThan(fill.tsEvent!)
      expect(dec(fill.lastPx).lte(child.price!)).toBe(true)
      expect(dec(fill.afterMid!).gte(fill.beforeMid!)).toBe(true)
    }
  }
})
