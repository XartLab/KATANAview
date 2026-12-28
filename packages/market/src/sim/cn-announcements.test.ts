// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_ANNOUNCEMENT_TYPES } from '../wire/cn/premarket'
import { querySimCnPremarket } from './cn-premarket'

// 模拟公告（#2745）：平常的日子取得全、每月最后一个交易日（模拟的披露高峰）取不全；照时点只给此刻以前披露的；同一刻取两次一样。

const beijing = (text: string) => Date.parse(`${text}+08:00`)
const query = (now: number, params: Record<string, unknown> = {}) =>
  querySimCnPremarket({ now: () => now }, 'cn.announcements', params) as Promise<
    Awaited<ReturnType<typeof querySimCnPremarket>> & {
      coverage: { from: number; to: number; reached: number; complete: boolean; scanned: number }
    }
  >

describe('模拟公告', () => {
  it('平常的周五盘中：上一个交易日 15:00 以来，取全；每一类都有', async () => {
    const now = beijing('2026-12-04T10:00:00')
    const table = await query(now)
    const from = beijing('2026-12-03T15:00:00')
    expect(table.coverage).toEqual({
      from,
      to: now,
      reached: from,
      complete: true,
      scanned: table.rows.length,
    })
    expect(table.source.incomplete).toBeUndefined()
    expect(table.availableAt).toBe(now)
    expect(new Set(table.rows.map((row) => row.type))).toEqual(new Set(CN_ANNOUNCEMENT_TYPES))
    for (const row of table.rows) {
      expect(row.time as number).toBeGreaterThanOrEqual(from)
      expect(row.time as number).toBeLessThanOrEqual(now)
    }
    const times = table.rows.map((row) => row.time as number)
    expect(times).toEqual([...times].sort((a, b) => b - a))
    expect(table.rows.some((row) => String(row.name).startsWith('*ST'))).toBe(true)
  })

  it('照时点：16:10 披露的严重异常波动，16:00 看不到、16:20 看得到', async () => {
    const severe = (rows: { type?: unknown; time?: unknown }[]) =>
      rows.filter((row) => row.type === 'severeAbnormal' && row.time === beijing('2026-12-04T16:10:00'))
    expect(severe((await query(beijing('2026-12-04T16:00:00'))).rows)).toHaveLength(0)
    expect(severe((await query(beijing('2026-12-04T16:20:00'))).rows)).toHaveLength(1)
  })

  it('周一盘前：上周五 15:00 以来（含周末只写日子的），翻得完', async () => {
    const table = await query(beijing('2026-12-07T08:30:00'))
    expect(table.coverage.complete).toBe(true)
    expect(table.coverage.from).toBe(beijing('2026-12-04T15:00:00'))
  })

  it('每月最后一个交易日（2026-11-30）当天就超过 3000 条：取不全，写查到哪一刻', async () => {
    const now = beijing('2026-11-30T10:00:00')
    const table = await query(now)
    expect(table.coverage.complete).toBe(false)
    expect(table.coverage.reached).toBeGreaterThan(table.coverage.from)
    expect(table.rows.filter((row) => (row.time as number) >= beijing('2026-11-30T00:00:00'))).toHaveLength(3000)
    expect(table.source.incomplete).toContain('page limit')
  })

  it('提醒只留归得进类的、总数还是全部公告；增减持只留标题带增持、减持的；写了明天回 not_ready；同一刻取两次一样', async () => {
    const now = beijing('2026-12-04T20:00:00')
    const [all, reminders] = [await query(now), await query(now, { kind: 'reminders' })]
    expect(reminders.rows).toEqual(all.rows.filter((row) => row.type !== 'other'))
    expect(reminders.coverage.scanned).toBe(all.rows.length)
    const holdings = await query(now, { kind: 'holdings' })
    expect(holdings.rows.length).toBeGreaterThan(0)
    for (const row of holdings.rows) expect(String(row.title)).toMatch(/增持|减持/)
    await expect(query(now, { date: '2026-12-05' })).rejects.toMatchObject({ reason: { code: 'not_ready' } })
    expect(await query(now)).toEqual(await query(now))
  })
})
