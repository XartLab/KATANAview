// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import type { Bar } from '@katanaview/chart'
import { loadPine } from '@katanaview/pine-wasm'
import { describe, expect, it, vi } from 'vite-plus/test'

// Worker 换成同一进程里直接跑 wasm（真引擎、真输出，只是不起 Worker）。
vi.mock('./client', async () => {
  const pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
  return {
    pineSessionStats: async (request: Parameters<typeof pine.sessionStats>[0]) => ({
      ok: true as const,
      stats: pine.sessionStats(request),
    }),
  }
})
vi.resetModules()
const { sessionRow, sessionStatsRows } = await import('./session-stats')

const DAY = 86_400_000
// 2024-01-01 周一；周一到周五的开高低收同 packages/pine-wasm/src/index.test.ts 里手算的那一周。
const week: Bar[] = [
  [100, 105, 95, 102],
  [104, 106, 101, 105],
  [103, 104, 100, 101],
  [101, 103, 99, 102],
  [102, 102, 102, 102],
].map(([open, high, low, close], index) => ({
  time: Date.UTC(2024, 0, 1) + index * DAY,
  open,
  high,
  low,
  close,
  volume: 1,
}))

describe('时段统计的表', () => {
  it('日线：六个问题各一行；能答的数跟手算的一致，要小时线的写明原因、数是空', async () => {
    const rows = await sessionStatsRows(week)
    expect(rows.map((row) => row.outcome)).toEqual([
      'gap_fill',
      'day_up',
      'prior_high_break',
      'prior_low_break',
      'first_bar_high_break',
      'first_bar_low_break',
    ])
    const by = Object.fromEntries(rows.map((row) => [row.outcome, row]))
    expect([by.day_up.hits, by.day_up.n, by.day_up.rate]).toEqual([3, 5, 0.6])
    expect([by.prior_high_break.hits, by.prior_high_break.n]).toEqual([1, 4])
    expect([by.prior_low_break.hits, by.prior_low_break.n]).toEqual([2, 4])
    expect([by.gap_fill.hits, by.gap_fill.n]).toEqual([1, 2])
    // 95% 区间包住命中率；样本才 5 天，两半对比不显示。
    expect(by.day_up.low!).toBeLessThan(0.6)
    expect(by.day_up.high!).toBeGreaterThan(0.6)
    expect([by.day_up.older, by.day_up.newer, by.day_up.agree]).toEqual([null, null, null])
    for (const outcome of ['first_bar_high_break', 'first_bar_low_break'] as const) {
      expect([by[outcome].n, by[outcome].rate, by[outcome].low]).toEqual([null, null, null])
      expect(by[outcome].note).not.toBe('')
    }
  })

  it('每一种没有答案的原因都变成一行带说明、没有数的行', () => {
    for (const reason of ['no_bars', 'too_coarse', 'needs_intraday', 'unknown_outcome', 'bad_filter'] as const) {
      const row = sessionRow('day_up', { ok: false, reason })
      expect([row.n, row.rate]).toEqual([null, null])
      expect(row.note, reason).not.toBe('')
    }
  })

  it('没有 K 线：每个问题都是「还没有 K 线」，不画数', async () => {
    const rows = await sessionStatsRows([])
    expect(rows).toHaveLength(6)
    expect(rows.every((row) => row.n === null && row.note !== '')).toBe(true)
  })

  it('引擎带的说明（小时线的开盘、没有缺口）写进说明列', () => {
    const base = {
      ok: true as const,
      outcome: 'gap_fill' as const,
      intraday: false,
      sessions: 3,
      span: null,
      estimate: { hits: 0, n: 0, proportion: null, interval: null },
      stability: null,
      per_year: [],
      timing: null,
    }
    expect(sessionRow('gap_fill', { ...base, notes: ['no_gaps'] }).note).not.toBe('')
    expect(sessionRow('gap_fill', { ...base, notes: ['boundary_open', 'no_gaps'] }).note).toContain(' / ')
    expect(sessionRow('gap_fill', { ...base, notes: [] }).note).toBe('')
  })
})
