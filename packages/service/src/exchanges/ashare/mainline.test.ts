// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { createMainline } from './mainline.ts'

// 2026-12-04（周五）16:00 北京时间。
const NOW = Date.parse('2026-12-04T08:00:00Z')

const table = (dataset: string, rows: DatasetRow[]): DatasetTable => ({
  dataset,
  asOf: NOW,
  availableAt: NOW,
  source: { provider: 'test', fallback: false },
  rows,
})

/** 每天三只带「A」的涨停；那天的日期写进名字，查出来的数能看出是哪天的。 */
const reasonsOf = (date: string) =>
  table(
    'cn.limitUpReasons',
    [1, 2, 3].map((n) => ({
      symbol: `00000${n}.XSHE`,
      name: `${date}-${n}`,
      reasons: 'A',
      streakLabel: `${n}天${n}板`,
    })),
  )

function setup(options: { missing?: Set<string>; noPool?: Set<string> } = {}) {
  const asked: string[] = []
  const mainline = createMainline({
    now: () => NOW,
    reasons: async (date) => {
      asked.push(date)
      if (options.missing?.has(date)) throw new Error('同花顺没有这一天')
      return reasonsOf(date)
    },
    limitUp: async (date) => {
      asked.push(date)
      if (options.noPool?.has(date)) throw new Error('东方财富没有这一天')
      return table('cn.limitUp', [{ symbol: '000003.XSHE', streak: 7, amount: 1 }])
    },
  })
  return { mainline, asked }
}

describe('cn.mainline（本机服务）', () => {
  it('往日回放只取所选那天及以前的数据（PIT）', async () => {
    const { mainline, asked } = setup()
    const result = await mainline.query(5, '2026-11-27')
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((date) => date <= '2026-11-27')).toBe(true)
    expect([...new Set(result.rows.map((row) => row.date))]).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
    ])
    expect(result.rows.every((row) => String(row.date) <= '2026-11-27')).toBe(true)
    expect(result.asOf).toBe(Date.parse('2026-11-27T07:00:00Z'))
  })

  it('取不到涨停原因的日子是占位行与原因，不补；取不到涨停池的日子板数按「N天M板」估并写明', async () => {
    const { mainline } = setup({ missing: new Set(['2026-12-03']), noPool: new Set(['2026-12-02']) })
    const result = await mainline.query(3, '2026-12-04')
    const missing = result.rows.filter((row) => row.date === '2026-12-03')
    expect(missing).toHaveLength(1)
    expect(missing[0]!.theme).toBeNull()
    expect(missing[0]!.covered).toBe(false)
    expect(String(missing[0]!.missing)).toContain('同花顺没有这一天')
    const estimated = result.rows.find((row) => row.date === '2026-12-02')!
    expect(estimated.maxBoards).toBe(3)
    expect(String(estimated.missing)).toContain('N天M板')
    const full = result.rows.find((row) => row.date === '2026-12-04')!
    expect(full.maxBoards).toBe(7)
    expect(full.leader).toBe('2026-12-04-3')
  })

  it('取不到的往日 30 分钟内不再问上游', async () => {
    const { mainline, asked } = setup({ missing: new Set(['2026-12-03']) })
    await mainline.query(2, '2026-12-04')
    const first = asked.filter((date) => date === '2026-12-03').length
    await mainline.query(2, '2026-12-04')
    expect(asked.filter((date) => date === '2026-12-03').length).toBe(first)
  })

  it('还没到的日子照涨停池的规矩抛错', async () => {
    const { mainline } = setup()
    await expect(mainline.query(5, '2026-12-08')).rejects.toThrow()
  })
})
