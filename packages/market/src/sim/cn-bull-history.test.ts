// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnBullHistory } from './cn-bull-history'

const NOW = Date.parse('2026-10-23T12:00:00Z')
const clock = { now: () => NOW }
const query = (params: Record<string, unknown>) => querySimCnBullHistory(clock, 'cn.bullHistory', params)

describe('模拟历史牛股（#2729）', () => {
  it('同一天取两次逐项相等；按涨幅从高到低、rank 从 1 起；同一只票最多 3 段且互不重叠', async () => {
    const table = await query({ days: '60' })
    expect(await query({ days: '60' })).toEqual(table)
    const gains = table.rows.map((row) => Number(row.changePercent))
    expect(gains).toEqual([...gains].sort((a, b) => b - a))
    expect(table.rows.map((row) => row.rank)).toEqual(table.rows.map((_, index) => index + 1))
    const bySymbol = new Map<string, typeof table.rows>()
    for (const row of table.rows) bySymbol.set(String(row.symbol), [...(bySymbol.get(String(row.symbol)) ?? []), row])
    for (const rows of bySymbol.values()) {
      expect(rows.length).toBeLessThanOrEqual(3)
      const spans = rows
        .map((row) => [String(row.startDate), String(row.peakDate)])
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      for (let at = 1; at < spans.length; at++) expect(spans[at][0] > spans[at - 1][1]).toBe(true)
    }
  })

  it('有像样的牛股段（模拟品种由真实算法算出、带涨停与连板）、有题材、有「—」、有进行中、有最坏形状', async () => {
    const { rows } = await query({ days: '60' })
    const simulated = rows.filter((row) => !['600999.XSHG', '301999.XSHE'].includes(String(row.symbol)))
    expect(simulated.filter((row) => Number(row.changePercent) >= 50).length).toBeGreaterThanOrEqual(3)
    expect(simulated.some((row) => Number(row.maxStreak) >= 2)).toBe(true)
    expect(rows.some((row) => typeof row.theme === 'string')).toBe(true)
    expect(rows.some((row) => row.theme === null)).toBe(true)
    expect(rows.some((row) => row.ongoing === true && row.peakDate === '2026-10-23')).toBe(true)
    expect(rows.find((row) => row.symbol === '600999.XSHG')).toMatchObject({ st: true, changePercent: 1234.56 })
    expect(rows[0].archiveFrom).toBe('2025-09-22')
  })

  it('PIT：回放到往日只用那天及以前的日线，见顶日不晚于那天', async () => {
    const { rows } = await query({ days: '20', date: '2026-06-01' })
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(String(row.peakDate) <= '2026-06-01').toBe(true)
  })

  it('参数不对抛 invalid_request', async () => {
    await expect(query({ days: '30' })).rejects.toMatchObject({ code: 'invalid_request' })
  })
})
