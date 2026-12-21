// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_MARKET_STATS, CN_MARKET_TREND } from '../wire/cn/market-stats'
import { querySimCnMarketStats } from './cn-market-stats'

/** 2026-09-30（周三，交易日）北京时间 20:00。 */
const clock = { now: () => Date.parse('2026-09-30T12:00:00Z') }

describe('模拟的大盘指标与趋势强度', () => {
  it('列与定义一致；同一天取两次逐项相等；前一个交易日没有存档；涨平跌加起来是有成交的只数（停牌不算）', async () => {
    const first = await querySimCnMarketStats(clock, 'cn.marketStats', {})
    const row = first.rows[0]!
    expect(Object.keys(row).sort()).toEqual(CN_MARKET_STATS.fields.map((item) => item.name).sort())
    expect(await querySimCnMarketStats(clock, 'cn.marketStats', {})).toEqual(first)
    expect(Number(row.rising) + Number(row.unchanged) + Number(row.falling)).toBe(row.total)
    expect(row.total).toBe(4980)
    await expect(querySimCnMarketStats(clock, 'cn.marketStats', { date: '2026-09-29' })).rejects.toThrow(/没有存档/)
  })

  it('快照存档只有最近 5 天：更早的由日线算，换手空着、写原因', async () => {
    const recent = (await querySimCnMarketStats(clock, 'cn.marketStats', { date: '2026-09-28' })).rows[0]!
    expect(recent).toMatchObject({ basis: 'snapshot', missing: null })
    const older = (await querySimCnMarketStats(clock, 'cn.marketStats', { date: '2026-09-10' })).rows[0]!
    expect(older).toMatchObject({ basis: 'dayBars', avgTurnover: null, highTurnover: null })
    expect(older.missing).toBeTruthy()
  })

  it('走势：days 行，从早到晚；缺口那天各列空着写原因；存档头 59 天没有 MA60；换区间同一天的数不变', async () => {
    const table = await querySimCnMarketStats(clock, 'cn.marketTrend', { days: '250' })
    expect(table.rows).toHaveLength(250)
    expect(Object.keys(table.rows[0]!).sort()).toEqual(CN_MARKET_TREND.fields.map((item) => item.name).sort())
    expect(table.rows.at(-1)!.date).toBe('2026-09-30')
    expect(table.rows.at(-2)).toMatchObject({ aboveMa5: null, total: null })
    expect(table.rows.at(-2)!.missing).toBeTruthy()
    expect(table.rows[0]).toMatchObject({ aboveMa60: null, newHigh60: null })
    expect(table.rows[0]!.aboveMa5).not.toBeNull()
    const short = await querySimCnMarketStats(clock, 'cn.marketTrend', { days: 20 })
    expect(short.rows.at(-1)).toEqual(table.rows.at(-1))
  })
})
