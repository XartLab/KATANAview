// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnPremarket } from './cn-premarket'

// 模拟的竞价榜（#2666）：跑真实源的同一份算法（cn-auction.ts），这里只查模拟源自己造的情形在表里看得见。

const at = (iso: string) => ({ now: () => Date.parse(iso) })
const trailOf = (row: Record<string, unknown> | undefined) => JSON.parse(String(row?.trail)) as (number | null)[]

describe('模拟的竞价榜', () => {
  it('往日：09:21 整份缺、晚到的票前几分钟是 null；收益与次日都有，次日停牌的写原因', async () => {
    const table = await querySimCnPremarket(at('2026-12-22T20:00:00+08:00'), 'cn.auction', { date: '2026-12-18' })
    const rows = new Map(table.rows.map((row) => [row.symbol, row]))
    expect(trailOf(rows.get('605989.XSHG'))[6]).toBeNull()
    expect(trailOf(rows.get('309788.XSHE')).slice(0, 7)).toEqual([null, null, null, null, null, null, null])
    expect(rows.get('309788.XSHE')!.lateAmount).toBeNull()
    expect(rows.get('605989.XSHG')).toMatchObject({ limit: 'up', prevStreak: 2, themes: expect.any(String) })
    expect(rows.get('605986.XSHG')).toMatchObject({ limit: 'down' })
    expect(rows.get('004995.XSHE')).toMatchObject({ nextChange: null, nextNote: 'suspended' })
    expect(typeof rows.get('605988.XSHG')!.nextChange).toBe('number')
    const recap = await querySimCnPremarket(at('2026-12-22T20:00:00+08:00'), 'cn.auctionRecap', { date: '2026-12-18' })
    expect(recap.rows.map((row) => row.group)).toEqual(['vane', 'all'])
    expect(recap.rows[0]).toMatchObject({ count: 10 })
  })

  it('竞价进行中：只给已经过去的分钟；09:15 这一分钟还一份都没有，说刚开始', async () => {
    const live = await querySimCnPremarket(at('2026-12-22T09:18:20+08:00'), 'cn.auction', {})
    expect(live.asOf).toBe(Date.parse('2026-12-22T09:17:30+08:00'))
    expect(trailOf(live.rows[0]).slice(3)).toEqual([null, null, null, null, null, null, null, null])
    // 09:30 开盘之前没有开盘到收盘、全天：写 preOpen，不拿竞价价当现价算出一个数。
    expect(live.rows[0]).toMatchObject({
      lateAmount: null,
      fromOpen: null,
      dayChange: null,
      dayNote: 'preOpen',
      nextNote: 'pending',
    })
    await expect(querySimCnPremarket(at('2026-12-22T09:15:20+08:00'), 'cn.auction', {})).rejects.toThrow('刚开始')
    await expect(
      querySimCnPremarket(at('2026-12-22T09:00:00+08:00'), 'cn.auction', { date: '2026-12-22' }),
    ).rejects.toThrow('还没到')
  })
})
