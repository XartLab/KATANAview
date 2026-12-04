// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_MARKET_STATS, CN_MARKET_TREND } from '../wire/cn/market-stats'
import { querySimCnMarketStats } from './cn-market-stats'

/** 2026-09-30（周三，交易日）北京时间 20:00。 */
const clock = { now: () => Date.parse('2026-09-30T12:00:00Z') }

describe('模拟的大盘指标与趋势强度', () => {
  it('列与定义一致；同一天取两次逐项相等；前一个交易日没有存档', async () => {
    const first = await querySimCnMarketStats(clock, 'cn.marketStats', {})
    expect(Object.keys(first.rows[0]!).sort()).toEqual(CN_MARKET_STATS.fields.map((item) => item.name).sort())
    expect(await querySimCnMarketStats(clock, 'cn.marketStats', {})).toEqual(first)
    await expect(querySimCnMarketStats(clock, 'cn.marketStats', { date: '2026-09-29' })).rejects.toThrow(/没有存档/)
  })

  it('走势：days 行，从早到晚，倒数第二天各列空着、写原因', async () => {
    const table = await querySimCnMarketStats(clock, 'cn.marketTrend', { days: '30' })
    expect(table.rows).toHaveLength(30)
    expect(Object.keys(table.rows[0]!).sort()).toEqual(CN_MARKET_TREND.fields.map((item) => item.name).sort())
    expect(table.rows.at(-1)!.date).toBe('2026-09-30')
    expect(table.rows.at(-2)!.aboveMa5).toBeNull()
    expect(table.rows.at(-2)!.missing).toBeTruthy()
  })
})
