// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { nativeModulePath } from '@katanaview/data-engine'
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnCycle } from './sim-ashare-cycle.ts'
import { createAshareUniverse } from './sim-ashare-universe.ts'

// 同一块看板里的数要对得上：涨停池、涨跌分布、情绪周期、日线梯队、个股的日 K 与分钟 K 都出自同一个模拟市场。原生模块没编时跳过。
const built = existsSync(nativeModulePath())
const DATE = '2026-12-17'
const now = Date.parse('2026-12-18T09:00:00Z')
const clock = { now: () => now }
/** 2026-12-18 北京时间 10:30，盘中。 */
const intraday = Date.parse('2026-12-18T02:30:00Z')
const signal = new AbortController().signal

describe.skipIf(!built)('模拟全市场：各处的数一致', () => {
  const universe = createAshareUniverse()

  it('涨停池、涨跌分布、情绪周期、日线梯队的涨停只数一样', async () => {
    const limitUp = universe.poolRows('cn.limitUp', DATE)
    expect(limitUp.length).toBeGreaterThan(0)
    expect(universe.breadthRow(DATE).limitUp).toBe(limitUp.length)
    const phase = (await querySimCnCycle(clock, 'cn.marketPhase', { date: DATE, days: 1 })).rows[0]!
    expect(Number(phase.firstBoard) + Number(phase.ge2)).toBe(limitUp.length)
    const ladder = await querySimCnCycle(clock, 'cn.limitLadder', { date: DATE })
    expect(ladder.rows.filter((row) => row.status === 'limit_up')).toHaveLength(limitUp.length)
  })

  it('涨停池里的票：日 K 收在涨停价，分钟 K 收在日 K 的收盘', async () => {
    const feed = universe.feed(clock)
    for (const row of universe.poolRows('cn.limitUp', DATE).slice(0, 5)) {
      const symbol = String(row.symbol)
      const days = await feed.getBars({ symbol, interval: 'D', limit: 3, signal })
      const day = days.find((bar) => bar.time === Date.parse(`${DATE}T00:00:00Z`))!
      expect(day.close).toBe(row.price)
      const minutes = await feed.getBars({
        symbol,
        interval: 'M1',
        start: Date.parse(`${DATE}T00:00:00Z`),
        end: Date.parse(`${DATE}T23:59:00Z`),
        limit: 300,
        signal,
      })
      expect(minutes).toHaveLength(240)
      expect(minutes.at(-1)!.close).toBe(day.close)
      expect(Math.max(...minutes.map((bar) => bar.high))).toBe(day.high)
    }
  })

  it('热门板块里的每个板块都点得开，涨跌家数跟点开的成分一样；名单类的有几千只', async () => {
    for (const type of ['concept', 'industry'] as const) {
      // 盘中（10:30）：日线是全天的，行情是此刻的，两边按不同的数就会对不上。
      const boards = universe.boardRows(type, '2026-12-18', intraday)
      for (const board of boards.slice(0, 5)) {
        const members = universe.boardMemberRows(String(board.code), intraday)
        // 概念与行业同名时按名字认的是概念（同真实源），按代码才认得到行业。
        if (type === 'concept') expect(universe.boardMemberRows(String(board.name), intraday)).toEqual(members)
        // 热门板块的涨跌家数跟点开的成分数的是同一份归属、同一刻的行情：同一屏上对得上。
        const live = members.filter((row) => !row.suspended)
        expect(board.rising).toBe(live.filter((row) => Number(row.changePercent) > 0).length)
        expect(board.falling).toBe(live.filter((row) => Number(row.changePercent) < 0).length)
        if (live.length > 0) expect(board.leaderChangePercent).toBe(live[0]!.changePercent)
      }
    }
    expect(universe.boardMemberRows('融资融券', now).length).toBeGreaterThan(3000)
    expect(() => universe.boardMemberRows('nope', now)).toThrow('没有板块')
  })

  it('目录里有五千只，模拟行情原来那几只也在、用同一个代码', () => {
    const refs = universe.instruments().map((item) => item.ref)
    expect(refs).toHaveLength(5000)
    expect(refs).toContain('605990.XSHG')
    expect(universe.quote('605990.XSHG', now)?.prevClose).toBeGreaterThan(0)
  })
})
