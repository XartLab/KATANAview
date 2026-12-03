// SPDX-License-Identifier: AGPL-3.0-only
import { D } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { runAshareHistory, type HistoricalInput } from './ashare-paper.ts'

const codes = Array.from({ length: 100 }, (_, i) => `${600000 + i}.SH`)
const rotate = (list: string[], count: number) => [...list.slice(count), ...list.slice(0, count)]
const bars = () =>
  Object.fromEntries(
    codes.map((code) => [code, { prevClose: 10, open: 10, high: 11, low: 9, close: 10, volume: 1000 }]),
  )
const input = (): HistoricalInput => ({
  universe: 100,
  model: { checkpoint: 'test.pt', trainEnd: '2026-03-09', valStart: '2026-03-10' },
  excludedActions: [],
  anchors: [
    {
      anchor: '2026-03-04',
      executionDate: '2026-03-05',
      rankings: {
        weekly_top10: codes,
        risk_adjusted: rotate(codes, 10),
        downside: rotate(codes, 20),
        balanced: rotate(codes, 30),
      },
      bars: bars(),
    },
    {
      anchor: '2026-03-11',
      executionDate: '2026-03-12',
      rankings: {
        weekly_top10: [...codes.slice(8, 18), ...codes.slice(0, 8), ...codes.slice(18)],
        risk_adjusted: rotate(codes, 18),
        downside: rotate(codes, 28),
        balanced: rotate(codes, 38),
      },
      bars: bars(),
    },
  ],
})

describe('KiT historical A-share paper replay', () => {
  it('runs five isolated paper accounts, uses actual fills for buffer, and reports orders, fees and cash', async () => {
    const result = await runAshareHistory(input())
    expect(result.runs).toHaveLength(5)
    expect(new Set(result.runs.map((run) => run.strategy)).size).toBe(5)
    const weekly = result.runs.find((run) => run.strategy === 'weekly_top10')!
    const buffered = result.runs.find((run) => run.strategy === 'buffered_top10')!
    expect(weekly.signals[0].targets).toEqual(codes.slice(0, 10))
    expect(weekly.signals[1].targets).toEqual(codes.slice(8, 18))
    expect(buffered.signals[1].targets).toEqual([...codes.slice(8, 10), ...codes.slice(0, 8)])
    expect(weekly.fills.some((fill) => fill.side === 'buy' && Number(fill.fees) > 0)).toBe(true)
    expect(weekly.fills.some((fill) => fill.side === 'sell')).toBe(true)
    expect(Number(weekly.cash)).toBeGreaterThanOrEqual(0)
    expect(Number(weekly.equity)).toBeGreaterThan(0)
    for (const run of result.runs) {
      let cash = new D(1_000_000)
      const quantities = new Map<string, number>()
      for (const fill of run.fills) {
        const quantity = Number(fill.qty)
        const previous = quantities.get(fill.symbol) ?? 0
        quantities.set(fill.symbol, previous + (fill.side === 'buy' ? quantity : -quantity))
        expect(quantities.get(fill.symbol)).toBeGreaterThanOrEqual(0)
        const notional = new D(fill.price).times(fill.qty)
        cash = (fill.side === 'buy' ? cash.minus(notional) : cash.plus(notional)).minus(fill.fees)
      }
      expect(cash.minus(run.cash).abs().lt('0.0001')).toBe(true)
      for (const position of run.positions) expect(Number(position.qty)).toBe(quantities.get(position.symbol))
      expect(quantities.size).toBeGreaterThan(0)
      const equity = run.positions.reduce((sum, position) => sum.plus(position.value), new D(run.cash))
      expect(equity.minus(run.equity).abs().lt('0.0001')).toBe(true)
    }
    expect(result.assumptions[0]).toMatchObject({ id: 'kit.history.training' })
  })

  it('uses the observed open only for execution sizing, and keeps cash non-negative after gaps and fees', async () => {
    const base = input()
    const changed = input()
    for (const bar of Object.values(changed.anchors[0].bars)) bar.open = 10.9
    const original = await runAshareHistory(base)
    const gap = await runAshareHistory(changed)
    for (let i = 0; i < 5; i++) {
      expect(gap.runs[i].signals[0].targets).toEqual(original.runs[i].signals[0].targets)
      expect(Number(gap.runs[i].cash)).toBeGreaterThanOrEqual(0)
      expect(gap.runs[i].fills.some((fill) => fill.side === 'buy' && fill.price === '10.92')).toBe(true)
    }
  })

  it('excludes securities with unresolved actions and never accepts a malformed universe', async () => {
    const data = input()
    data.excludedActions = [codes[0]]
    const result = await runAshareHistory(data)
    expect(result.runs.every((run) => run.signals.every((signal) => !signal.targets.includes(codes[0])))).toBe(true)
    const bad = input()
    bad.anchors[0].rankings.weekly_top10 = [codes[0], codes[0]]
    await expect(runAshareHistory(bad)).rejects.toThrow()
    const outOfOrder = input()
    outOfOrder.anchors[0].executionDate = '2026-03-12'
    await expect(runAshareHistory(outOfOrder)).rejects.toThrow('timeline')
  })

  it('reports a target that cannot meet the minimum stock lot instead of silently omitting it', async () => {
    const data = input()
    data.anchors[0].bars[codes[0]] = { prevClose: 5000, open: 5000, high: 5001, low: 4999, close: 5000, volume: 1000 }
    const result = await runAshareHistory(data)
    const weekly = result.runs.find((run) => run.strategy === 'weekly_top10')!
    expect(weekly.signals[0].targets).toContain(codes[0])
    expect(weekly.orders.some((order) => order.symbol === codes[0] && order.state === 'skipped' && order.reason)).toBe(
      true,
    )
  })
})
