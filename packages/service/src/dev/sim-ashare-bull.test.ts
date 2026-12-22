// SPDX-License-Identifier: AGPL-3.0-only
import { CN_BULL_AFTER_DAYS } from '@katanaview/market/cn-bull-history'
import { describe, expect, it } from 'vite-plus/test'
import { createSimBull } from './sim-ashare-bull.ts'

// 模拟行情的历史牛股（#2990）：没有原生模块时（单测与浏览器测试车道）用写死的几只模拟 A 股。
// 断言的是跟真实源同一条路的结果形状：存档 260 天、按涨幅排、启动不晚于见顶、题材只在最近 30 天的原因存档里有。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const clock = { now: () => EVENING }

describe('模拟的历史牛股（写死的几只）', () => {
  const bull = createSimBull(undefined)

  it('每只模拟股票一段，存档覆盖 260 个交易日、到当天为止', async () => {
    const table = await bull.query(clock, 'cn.bullHistory', { days: '20' })
    expect(table.rows.length).toBeGreaterThanOrEqual(4)
    const gains = table.rows.map((row) => Number(row.gainPercent))
    expect(gains).toEqual([...gains].sort((a, b) => b - a))
    for (const row of table.rows) {
      expect(row).toMatchObject({ archiveTo: '2026-09-30', archiveDays: 260, window: 20 })
      expect(Number(row.days)).toBeLessThanOrEqual(20)
      expect(String(row.startDate) < String(row.topDate)).toBe(true)
      if (row.drawdownPercent === null) expect(Number(row.afterDays)).toBeLessThan(CN_BULL_AFTER_DAYS)
      if (row.theme === null) expect(['noArchive', 'noReason']).toContain(row.themeNote)
    }
    expect(table.source.provider).toBe('sim')
  })

  it('走势：选中的票每天一行，最后一天前复权等于不复权', async () => {
    const top = (await bull.query(clock, 'cn.bullHistory', { days: '10' })).rows[0]!
    const path = await bull.query(clock, 'cn.bullPath', { symbol: String(top.symbol) })
    expect(path.rows.length).toBeGreaterThan(200)
    expect(path.rows.at(-1)!.close).toBe(path.rows.at(-1)!.rawClose)
    expect(path.rows.map((row) => row.date)).toContain(top.startDate)
  })
})
