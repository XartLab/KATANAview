// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_AUCTION_RULES, scoreAuction, type AuctionBase, type AuctionInput } from '../cn-auction-score'
import {
  querySimCnAuctionBase,
  querySimCnAuctionScored,
  SIM_AUCTION_MISSING_DATE,
  SIM_AUCTION_STRESS_DATE,
} from './cn-auction-base'

// 模拟的竞价评分数据（#2762）：竞价榜按默认规则打分，四档、数据不足、无竞价成交、两条规则都要有，界面与浏览器测试才测得到各种情形。

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+08:00`)
const clock = (now: number) => ({ now: () => now })
/** query 之后的口径：百分比换成小数（分析工具 functions.ts 的 ratioRow）。 */
const asRatio = (rows: readonly Record<string, unknown>[]): AuctionInput[] =>
  rows.map((row) => ({
    ...(row as AuctionInput),
    changePercent: typeof row.changePercent === 'number' ? row.changePercent / 100 : null,
  }))

async function scoredOn(date: string) {
  const now = at(date, '20:00')
  const auction = await querySimCnAuctionScored(clock(now), { date })
  const base = await querySimCnAuctionBase(clock(now), { date })
  const bases = new Map(base.rows.map((row) => [String(row.symbol), row as unknown as AuctionBase]))
  return { base, ...scoreAuction(asRatio(auction.rows), bases, DEFAULT_AUCTION_RULES, date) }
}

describe('模拟的竞价评分数据', () => {
  it('四档、数据不足、无竞价成交、两条规则都有', async () => {
    const { scored, idle } = await scoredOn('2026-09-30')
    const tiers = new Set(scored.map((row) => row.tier))
    expect([...tiers].sort()).toEqual(['firm', 'strong', 'thin', 'watch', 'weak'])
    expect(idle.length).toBeGreaterThan(0)
    expect(scored.some((row) => row.flags.highOpen)).toBe(true)
    expect(scored.some((row) => row.flags.surge)).toBe(true)
    expect(scored.some((row) => row.limitUp)).toBe(true)
    // 缺数的几种原因都有：新股没有基准、停过牌五天凑不齐、没有 09:20 快照。
    const missing = new Set(scored.flatMap((row) => row.parts.map((part) => part.missing)))
    for (const reason of ['noBase', 'shortHistory', 'noLate', 'noLimit']) expect(missing).toContain(reason)
    // 上市第 3 天、简称不带 C 的那只：靠基准的上市日判不设涨跌幅，涨 20% 不算竞价涨停。
    const fresh = scored.find((row) => row.symbol === '309706.XSHE')
    expect(fresh?.limitPercent).toBeNull()
    expect(fresh?.limitUp).toBe(false)
  })

  it('基准的数据时刻是上一个交易日 15:00；今天 09:25 之前点名要今天的也给', async () => {
    const base = await querySimCnAuctionBase(clock(at('2026-09-30', '09:00')), { date: '2026-09-30' })
    expect(base.asOf).toBe(at('2026-09-29', '15:00'))
    await expect(querySimCnAuctionBase(clock(at('2026-09-30', '09:00')), { date: '2026-10-09' })).rejects.toThrow()
  })

  it('压测日一万行；缺快照的那天回原因', async () => {
    const { scored, base } = await scoredOn(SIM_AUCTION_STRESS_DATE)
    expect(scored.length).toBeGreaterThanOrEqual(10_000)
    expect(base.rows.length).toBe(10_000)
    await expect(
      querySimCnAuctionScored(clock(at(SIM_AUCTION_MISSING_DATE, '20:00')), { date: SIM_AUCTION_MISSING_DATE }),
    ).rejects.toThrow(/竞价快照/)
  })
})
