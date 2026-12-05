// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { mainlineRanking, parseMainlineMembers } from '../cn-mainline'
import { isSimCnMainline, querySimCnMainline, simCnMainlineSpecs, simMainlineStocks } from './cn-mainline'

// 2026-12-04（周五）15:30 北京时间。
const clock = { now: () => Date.parse('2026-12-04T07:30:00Z') }

describe('模拟主线', () => {
  it('登记的是 cn.mainline', () => {
    expect(simCnMainlineSpecs().map((spec) => spec.id)).toEqual(['cn.mainline'])
    expect(isSimCnMainline('cn.mainline')).toBe(true)
  })

  it('同一时刻取两次逐项相等；窗口是 days 个交易日，最后一天是所选那天，不看它之后', async () => {
    const a = await querySimCnMainline(clock, { days: '20', date: '2026-11-20' })
    expect(await querySimCnMainline(clock, { days: '20', date: '2026-11-20' })).toEqual(a)
    const dates = [...new Set(a.rows.map((row) => row.date))]
    expect(dates).toHaveLength(20)
    expect(dates.at(-1)).toBe('2026-11-20')
    expect(a.rows.every((row) => String(row.date) <= '2026-11-20')).toBe(true)
  })

  it('有缺日、有超长题材、成员里没有 ST', async () => {
    const table = await querySimCnMainline(clock, { days: '30' })
    const { days, rows } = mainlineRanking(table.rows)
    expect(days.some((day) => !day.covered && day.missing)).toBe(true)
    expect(rows.some((row) => row.theme.length > 15)).toBe(true)
    const members = table.rows.flatMap((row) => parseMainlineMembers(row.members))
    expect(members.length).toBeGreaterThan(0)
    expect(members.some((member) => member.name.includes('ST'))).toBe(false)
    expect(table.rows.filter((row) => row.date === table.rows[0]!.date).length).toBeLessThanOrEqual(30)
  })

  it('造的输入里真有 ST 票（剔除是算法做的，不是没造）', () => {
    const stocks = Array.from({ length: 30 }, (_, i) => simMainlineStocks(`2026-11-${String(i + 1).padStart(2, '0')}`))
    expect(stocks.flat().some((stock) => stock?.name.includes('ST'))).toBe(true)
  })

  it('参数不对抛错', async () => {
    await expect(querySimCnMainline(clock, { days: '99' })).rejects.toThrow()
  })
})
