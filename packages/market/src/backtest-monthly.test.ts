// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { monthlyReturns } from './backtest-monthly.ts'

const utc = (time: number) => {
  const date = new Date(time)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 }
}
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`)

describe('monthlyReturns 手算', () => {
  // 本金 100：1 月末 110（+10%）；2 月先 99（-10%）再 108.9（+10%），2 月合成 0.9*1.1-1 = -1%
  const times = [at('2026-01-31'), at('2026-02-01'), at('2026-02-15')]
  const equity = [110, 99, 108.9]

  it('年 × 月，按月复利，百分数保留一位', () => {
    const table = monthlyReturns(times, equity, 100, utc)
    expect(table.years).toEqual([2026])
    expect(table.rows[0]!.months[0]).toBeCloseTo(10, 9)
    expect(table.rows[0]!.months[1]).toBeCloseTo(-1, 9)
    expect(table.rows[0]!.months[2]).toBeNull()
  })

  it('各月复利相乘 = 总收益', () => {
    const table = monthlyReturns(times, equity, 100, utc)
    const total = table.rows.flatMap((row) => row.months).reduce<number>((acc, v) => acc * (1 + (v ?? 0) / 100), 1)
    expect(total - 1).toBeCloseTo(108.9 / 100 - 1, 3)
  })

  it('跨年按年分行，升序', () => {
    const table = monthlyReturns([at('2025-12-31'), at('2026-01-02')], [101, 100.99], 100, utc)
    expect(table.years).toEqual([2025, 2026])
    expect(table.rows[0]!.months[11]).toBeCloseTo(1, 9)
  })

  it('空、一根、权益亏光后不崩', () => {
    expect(monthlyReturns([], [], 100, utc)).toEqual({ years: [], rows: [] })
    expect(monthlyReturns([at('2026-03-01')], [105], 100, utc).rows[0]!.months[2]).toBeCloseTo(5, 9)
    const ruined = monthlyReturns([at('2026-03-01'), at('2026-04-01'), at('2026-05-01')], [0, 0, 0], 100, utc)
    expect(ruined.rows[0]!.months[2]).toBe(-100)
    expect(ruined.rows[0]!.months[3]).toBe(0)
    expect(monthlyReturns([at('2026-03-01')], [5], 0, utc).rows[0]!.months[2]).toBe(0)
  })
})
