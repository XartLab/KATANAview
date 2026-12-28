// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay } from '@katanaview/market/rules'
import { describe, expect, it } from 'vite-plus/test'
import { createAbnormalEdge } from './abnormal-edge.ts'
import { buildMatrix } from './day-bars-calc.ts'
import type { DayFile } from './day-bars.ts'

const calendar = ['2026-12-25']
while (calendar.length < 40) calendar.unshift(previousTradingDay(calendar[0]!, 'cn'))

// 两天各涨 10%：第二天 3 日偏离 +21%。
const files = calendar.map((date, at): DayFile => {
  const close = at === 39 ? 12.1 : at === 38 ? 11 : 10
  const prev = at === 39 ? 11 : 10
  return { date, rows: [['600000.XSHG', '浦发银行', close, close, close, close, prev, 100, 1000]] } as DayFile
})
const matrix = buildMatrix(calendar, files)

const flat = (days: readonly string[] = calendar) => new Map(days.map((date) => [date, 0]))
/** 存档最后一天（2026-12-25 周五）收盘后。 */
const FRIDAY = Date.parse('2026-12-25T20:00:00+08:00')

function open(indexChanges: (ref: string) => Promise<Map<string, number>>, at = { now: FRIDAY }) {
  return createAbnormalEdge({
    matrixAt: async () => ({ matrix, end: 39 }),
    indexChanges,
    now: () => at.now,
  })
}

describe('异动边缘的本机服务', () => {
  it('上游只取五个指数；取不到的过一分钟再试，全取不到写原因', async () => {
    let down = true
    let asked = 0
    const at = { now: FRIDAY }
    const service = open(async () => {
      asked++
      if (down) throw new Error('上游挂了')
      return flat()
    }, at)
    await expect(service.query(undefined)).rejects.toMatchObject({ code: 'source_error' })
    down = false
    await expect(service.query(undefined)).rejects.toMatchObject({ code: 'source_error' })
    expect(asked).toBe(5)
    at.now += 61_000
    const table = await service.query(undefined)
    expect(table.rows[0]).toMatchObject({ symbol: '600000.XSHG', status: 'triggered', deviate3: 0.21 })
    expect(asked).toBe(10)
  })

  it('指数回得慢一天：不长期缓存；齐了以后同一天不重算', async () => {
    let lagging = true
    let asked = 0
    const at = { now: FRIDAY }
    const service = open(async () => {
      asked++
      return flat(lagging ? calendar.slice(0, -1) : calendar)
    }, at)
    expect((await service.query(undefined)).rows[0]).toMatchObject({ status: 'na', reason: 'noBenchmark' })
    lagging = false
    at.now += 61_000
    const first = await service.query(undefined)
    expect(first.rows[0]).toMatchObject({ status: 'triggered' })
    const second = await service.query(undefined)
    expect(second.rows).toEqual(first.rows)
    expect(asked).toBe(10)
  })

  it('存档落后于最后一个收完盘的交易日：写数据日期，不给明日触发', async () => {
    const quiet = buildMatrix(calendar, files.slice(0, 39))
    const make = (now: number) =>
      createAbnormalEdge({
        matrixAt: async () => ({ matrix: quiet, end: 38 }),
        indexChanges: async () => flat(),
        now: () => now,
      })
    // 周五 14:00：周五还没收完，周四的数算的「明日」就是周五。
    const inSession = await make(Date.parse('2026-12-25T14:00:00+08:00')).query(undefined)
    expect(inSession.rows[0]).toMatchObject({ date: '2026-12-24', nextDate: '2026-12-25' })
    expect(inSession.rows[0]!.nextMove).not.toBeNull()
    // 周五收盘后盘后包还没到：周五已经走完。
    const stale = await make(FRIDAY).query(undefined)
    expect(stale.rows[0]).toMatchObject({ date: '2026-12-24', nextMove: null, nextDate: null })
  })
})
