// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { matrixOf } from '../../dev/day-matrix.ts'
import type { DayFile, DayRow } from './day-bars.ts'
import { moveCalendar, writeDay } from './day-matrix.ts'
import { createDailyArchive } from './research-archive.ts'

// 全市场日线存档给脚本扫描的读口（#2170）：那天有行情的股票、一只票到某天的最近 N 个交易日；缺的日子写原因或记缺口，不插值。

const dates = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16']
const row = (ref: string, name: string, open: number, close: number, prev: number): DayRow => [
  ref,
  name,
  open,
  Math.max(open, close) + 0.1,
  Math.min(open, close) - 0.1,
  close,
  prev,
  1000,
  close * 1000,
]
const file = (date: string, rows: DayRow[]): DayFile => ({ date, rows })

// 600001 每天都有；600002 在 11-12 停牌（没有行情）；600003 只在最后一天有（新股）；11-13 整天没存档。
const files = [
  file('2026-11-10', [row('600001.XSHG', '甲', 10, 10.5, 10), row('600002.XSHG', '乙', 20, 20, 20)]),
  file('2026-11-11', [row('600001.XSHG', '甲', 10.5, 11, 10.5), row('600002.XSHG', '乙', 20, 21, 20)]),
  file('2026-11-12', [row('600001.XSHG', '甲', 11, 11.2, 11)]),
  file('2026-11-16', [
    row('600001.XSHG', '甲', 11.2, 12.32, 11.2),
    row('600002.XSHG', '乙', 21, 22, 21),
    row('600003.XSHG', '丙', 5, 6, 4),
  ]),
]
const archive = createDailyArchive(async () => matrixOf(dates, files))

describe('全市场日线存档的读口', () => {
  it('universe：那天有行情的股票；不写日期是存下的最新一天；没存档的日子写原因', async () => {
    const latest = await archive.universe(null)
    expect(latest).toMatchObject({ ok: true, asOf: '2026-11-16' })
    expect(latest.ok && latest.members.map((member) => member.symbol)).toEqual([
      '600001.XSHG',
      '600002.XSHG',
      '600003.XSHG',
    ])
    const stopped = await archive.universe('2026-11-12')
    expect(stopped.ok && stopped.members.map((member) => member.symbol)).toEqual(['600001.XSHG'])
    const missing = await archive.universe('2026-11-13')
    expect(missing).toMatchObject({ ok: false, error: 'no_day' })
    expect(!missing.ok && missing.message).toContain('2026-11-13')
  })

  it('bars：到那天为止最近 N 个存下的交易日，带昨收与成交额；缺的日子不在里面，缺了几天记在 gaps', async () => {
    const found = await archive.bars('600001.XSHG', '2026-11-16', 3)
    expect(found.ok && found.bars.map((bar) => bar.close)).toEqual([11, 11.2, 12.32])
    expect(found).toMatchObject({ prevClose: 11.2, asOf: '2026-11-16' })
    // 11-13 没存档：它夹在 11-12 与 11-16 之间，缺一天。
    expect(found.ok && found.gaps).toBe(1)
    expect(found.ok && found.bars[2]).toMatchObject({ open: 11.2, volume: 1000, amount: 12320 })
    // 600002 在 11-12 停牌、11-13 没存档：缺两天。
    const stopped = await archive.bars('600002.XSHG', null, 10)
    expect(stopped.ok && stopped.bars).toHaveLength(3)
    expect(stopped.ok && stopped.gaps).toBe(2)
    // 新股只有一天，第一根以前不算缺。
    const fresh = await archive.bars('600003.XSHG', null, 10)
    expect(fresh.ok && fresh.bars).toHaveLength(1)
    expect(fresh.ok && fresh.gaps).toBe(0)
  })

  it('bars：每根带交易所口径的前收；跟前一根之间缺了日子的那根记 gapBefore（日线基础读数跨缺口不给数，#2846）', async () => {
    const found = await archive.bars('600001.XSHG', null, 10)
    expect(found.ok && found.bars.map((bar) => bar.prevClose)).toEqual([10, 10.5, 11, 11.2])
    expect(found.ok && found.bars.map((bar) => bar.gapBefore ?? false)).toEqual([false, false, false, true])
    const stopped = await archive.bars('600002.XSHG', null, 10)
    expect(stopped.ok && stopped.bars.map((bar) => bar.gapBefore ?? false)).toEqual([false, false, true])
  })

  it('bars：asOf 那天这只票没有行情是 not_in_archive（ETF、指数、停牌），不拿前一天顶', async () => {
    expect(await archive.bars('600002.XSHG', '2026-11-12', 10)).toMatchObject({ ok: false, error: 'not_in_archive' })
    expect(await archive.bars('510300.XSHG', null, 10)).toMatchObject({ ok: false, error: 'not_in_archive' })
    expect(await archive.bars('600001.XSHG', '2026-11-13', 10)).toMatchObject({ ok: false, error: 'no_day' })
  })

  it('bars：目标日的 K 线不可用（开盘价是 0）是 invalid_bar，不拿前一根顶', async () => {
    const broken = createDailyArchive(async () =>
      matrixOf(
        ['2026-11-10', '2026-11-11'],
        [
          file('2026-11-10', [row('600004.XSHG', '丁', 10, 10.5, 10)]),
          file('2026-11-11', [row('600004.XSHG', '丁', 0, 10.5, 10.5)]),
        ],
      ),
    )
    const bad = await broken.bars('600004.XSHG', '2026-11-11', 5)
    expect(bad).toMatchObject({ ok: false, error: 'invalid_bar' })
    expect((await broken.bars('600004.XSHG', '2026-11-10', 5)).ok).toBe(true)
  })

  it('读到一半日历前移（#2973）：不论落在哪一步，给的都是那一天的数，不会错开一格', async () => {
    const moved = [...dates.slice(1), '2026-11-17']
    const whole = await archive.bars('600001.XSHG', '2026-11-16', 3)
    for (let hops = 0; hops < 8; hops++) {
      const matrix = matrixOf(dates, files)
      const live = createDailyArchive(async () => matrix)
      const asked = [live.bars('600001.XSHG', '2026-11-16', 3), live.universe('2026-11-12')]
      for (let hop = 0; hop < hops; hop++) await Promise.resolve()
      moveCalendar(matrix, moved)
      writeDay(matrix, file('2026-11-17', [row('600009.XSHG', '戊', 1, 1, 1)]))
      expect(await Promise.all(asked), `隔 ${hops} 步`).toEqual([whole, await archive.universe('2026-11-12')])
      // 按代码找票的表也要跟着换：新的一天才有的票找得到。
      expect(await live.bars('600009.XSHG', null, 3)).toMatchObject({ ok: true, asOf: '2026-11-17' })
    }
  })

  it('存档还是空的：直说，不交空名单', async () => {
    const empty = createDailyArchive(async () => {
      throw new Error('全市场日线存档里还没有数据')
    })
    expect(await empty.universe(null)).toMatchObject({ ok: false, error: 'empty' })
  })
})
