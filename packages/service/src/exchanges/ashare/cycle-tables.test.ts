// SPDX-License-Identifier: AGPL-3.0-only
// 真实数据的情绪周期、主线、梯队（#2969）。金样例由 tick-stock-panel 自己的函数算出
// （packages/data-engine/scripts/cycle_golden.py）：十七只票 × 45 天，含 ST、停牌、新股、一字板、炸板、跌停、除权日。
import { existsSync, readFileSync } from 'node:fs'
import { nativeModulePath } from '@katanaview/data-engine'
import { CN_DAILY_CYCLE } from '@katanaview/market/wire/cn/cycle'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { createCycleTables } from './cycle-tables.ts'
import { buildMatrix, type Matrix } from './day-bars-calc.ts'
import type { DayFile } from './day-bars.ts'
import type { Membership } from './theme-membership.ts'

const built = existsSync(nativeModulePath())
type Vectors = {
  dates: string[]
  files: DayFile[]
  concept: Membership['concept']
  tsp: {
    phase: Record<string, string | number | null>[]
    ladderUp: { symbol: string; status: string; boards: number }[]
    ladderDown: { symbol: string; status: string; boards: number }[]
    mainline: {
      date: string
      member: string
      limit_up_count: number
      ge2_count: number
      max_boards: number
      boards_sum: number
      rungs_filled: number
      leader_symbol: string
      score: number
    }[]
  }
}
const vectors = JSON.parse(
  readFileSync(new URL('../../../../data-engine/src/cycle.vectors.json', import.meta.url), 'utf8'),
) as Vectors
const { dates, files, tsp } = vectors
const LAST = dates.at(-1)!
/** 夹具最后一天（2026-08-17 周一）的晚上。 */
const NOW = Date.parse(`${LAST}T20:00:00+08:00`)
const membership: Membership = {
  fetchedAt: NOW,
  concept: vectors.concept,
  industry: [
    ['600001.XSHG', '机械设备-自动化设备'],
    ['600002.XSHG', '机械设备-通用设备'],
  ],
}
const VENUE: Record<string, string> = { SH: 'XSHG', SZ: 'XSHE', BJ: 'BJSE' }
const ref = (symbol: string) => symbol.replace(/\.(\w+)$/, (_, venue: string) => `.${VENUE[venue]}`)

/** 新股头几天不设涨跌幅：夹具里只有创业板那只，5 天。 */
const tables = (
  matrix: Matrix | (() => Promise<Matrix>),
  members: Membership | null = membership,
  failure: string | null = null,
) =>
  createCycleTables({
    matrix: typeof matrix === 'function' ? matrix : async () => matrix,
    noLimitDays: () => () => 5,
    membership: { load: async () => members, failure: () => failure },
    now: () => NOW,
  })
const archive = () => buildMatrix(dates, files)
const rowsOf = async (dataset: string, params: Record<string, unknown> = {}) =>
  (await tables(archive()).query(dataset, params)).rows
const reasonOf = async (query: Promise<unknown>) => {
  const error = await query.then(
    () => null,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(WireError)
  return (error as WireError).reason
}

describe.skipIf(!built)('对 tick-stock-panel 的金样例', () => {
  it('情绪周期：逐日的驱动量与阶段一样（停牌不断连板、除权日按参考价判涨停、新股头五天不算）', async () => {
    const rows = await rowsOf('cn.marketPhase', { days: 60 })
    // 45 天里头 20 天只用来走连板。
    expect(rows).toHaveLength(25)
    expect(
      rows.map((row) => ({
        date: row.date,
        max_consecutive: row.height,
        seal_rate: row.sealRate,
        first_board: row.firstBoard,
        ge2_count: row.ge2,
        ge3_count: row.ge3,
        ge5_count: row.ge5,
        // 最高板不到 3 板时 TSP 写 0，我们写空。
        ladder_completeness: row.ladderCompleteness ?? 0,
        promo_pool: row.promoPool,
        promo_rate: row.promoRate,
        phase: row.phase,
      })),
    ).toEqual(tsp.phase.slice(-25))
    expect(new Set(rows.map((row) => row.state))).toEqual(new Set([null]))
  })

  it.each(['up', 'down'] as const)('日线梯队（%s）：每只票的状态与档位一样', async (direction) => {
    const rows = await rowsOf('cn.limitLadder', { direction })
    const mine = rows
      .map((row) => ({ symbol: row.symbol, status: row.status, boards: row.boards }))
      .sort((a, b) => Number(b.boards) - Number(a.boards) || String(a.symbol).localeCompare(String(b.symbol)))
    const theirs = (direction === 'up' ? tsp.ladderUp : tsp.ladderDown).map((row) => ({
      ...row,
      symbol: ref(row.symbol),
    }))
    expect(mine).toEqual(theirs.sort((a, b) => b.boards - a.boards || a.symbol.localeCompare(b.symbol)))
  })

  it('主线：有涨停的每一天，题材、家数、最高板、龙头、主线分一样', async () => {
    const days = [...new Set(tsp.mainline.map((row) => row.date))]
    expect(days.length).toBeGreaterThanOrEqual(4)
    for (const date of days) {
      const rows = await rowsOf('cn.mainline', { date, minMembers: 4, maxMembers: 16 })
      const mine = rows.map((row) => [
        row.member,
        row.limitUpCount,
        row.ge2Count,
        row.maxBoards,
        row.boardsSum,
        row.rungsFilled,
        row.symbol,
        Number(Number(row.score).toFixed(4)),
      ])
      const theirs = tsp.mainline
        .filter((row) => row.date === date)
        .map((row) => [
          row.member,
          row.limit_up_count,
          row.ge2_count,
          row.max_boards,
          row.boards_sum,
          row.rungs_filled,
          ref(row.leader_symbol),
          Number(row.score.toFixed(4)),
        ])
      const byName = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]))
      expect(mine.sort(byName), date).toEqual(theirs.sort(byName))
    }
  })
})

describe.skipIf(!built)('真实存档上的几处定法', () => {
  it('阶段龙头用阶段结束日的简称，次日戴帽不改写已结束的阶段', async () => {
    const renamed = files.map(({ date, rows }): DayFile => ({
      date,
      rows: rows.map(([symbol, name, ...bar]) => [
        symbol,
        symbol === '600001.XSHG' && date >= '2026-08-14' ? 'ST沪主' : name,
        ...bar,
      ]),
    }))
    const { rows } = await tables(buildMatrix(dates, renamed)).query('cn.phaseSegments', { days: 60 })
    expect(rows).toContainEqual(
      expect.objectContaining({ start: '2026-07-14', end: '2026-08-13', symbol: '600001.XSHG', name: '沪主一字' }),
    )
  })

  it('ST 按那天的简称判涨跌停（PIT）：那天还没戴帽的，后来改名 ST 不改写往日', async () => {
    // 2026-07-06 前主板 ST 是 5%：22 个交易日到 07-03，最后一天涨 5%；07-06 又存了一天。
    const calendar: string[] = []
    for (let at = Date.parse('2026-06-03'); calendar.length < 24; at += 86_400_000)
      if (![0, 6].includes(new Date(at).getUTCDay())) calendar.push(new Date(at).toISOString().slice(0, 10))
    const day = '2026-07-03'
    const query = async (nameOn: (date: string) => string) =>
      (
        await tables(
          buildMatrix(
            calendar,
            calendar.map((date) => {
              const close = date >= day ? 10.5 : 10
              return {
                date,
                rows: [['600009.XSHG', nameOn(date), 10, close, 10, close, date > day ? 10.5 : 10, 1000, 10_000]],
              }
            }),
          ),
        ).query('cn.limitLadder', { date: day })
      ).rows
    expect(calendar.indexOf(day)).toBeGreaterThanOrEqual(20)
    expect(await query(() => 'ST沪主')).toMatchObject([{ status: 'limit_up', boards: 1, name: 'ST沪主' }])
    expect(await query((date) => (date > day ? 'ST沪主' : '沪主'))).toEqual([])
  })
  it('同一份存档同一组参数只算一次；存档换了重算', async () => {
    const matrix = archive()
    let current = matrix
    const query = tables(async () => current)
    const first = (await query.query('cn.limitLadder', {})).rows
    expect((await query.query('cn.limitLadder', { date: LAST })).rows).toEqual(first)
    expect((await query.query('cn.limitLadder', {})).rows).toBe(first)
    current = buildMatrix(dates, files.slice(0, -1))
    expect((await query.query('cn.limitLadder', {})).asOf).toBe(Date.parse(`${dates.at(-2)}T15:00:00+08:00`))
  })
})

const DATASETS = CN_DAILY_CYCLE.map(({ id }) => id)

describe('没有日线时写原因', () => {
  it('主线区分成分还在取和取失败', async () => {
    const without = tables(archive(), null)
    for (const dataset of ['cn.mainline', 'cn.mainlineLeaders'])
      expect(await reasonOf(without.query(dataset, {})), dataset).toEqual({
        code: 'not_ready',
        text: '板块成分还在取（23 页，约两分钟）',
      })
    const failed = await reasonOf(tables(archive(), null, '超时').query('cn.mainline', {}))
    expect(failed?.text).toBe('板块成分没取全，后台会再取（超时）')
  })

  it('要的那天：休市、还没出、没存到、太早，各写各的', async () => {
    const query = (date: string, matrix = archive()) => reasonOf(tables(matrix).query('cn.limitLadder', { date }))
    expect(await query('2026-08-16')).toMatchObject({ code: 'non_trading_day' })
    expect(await query('2026-08-18')).toEqual({ code: 'not_ready', text: '2026-08-18 的日线收盘后 17:30 起才有' })
    expect(
      await query(
        dates.at(-2)!,
        buildMatrix(
          dates,
          files.filter((file) => file.date !== dates.at(-2)),
        ),
      ),
    ).toEqual({
      code: 'not_ready',
      text: `${dates.at(-2)} 的日线还没取到，后台在补`,
    })
    expect(await query('2026-01-05')).toEqual({
      code: 'source_unsupported',
      text: '2026-01-05 太早了，日线只存最近 45 个交易日',
    })
  })

  it.each(DATASETS)('%s：日线存档还空着，原样给 not_ready', async (dataset) => {
    const empty = async () => {
      throw new WireError('source_error', '还空着', { code: 'not_ready', text: '还空着' })
    }
    expect(await reasonOf(tables(empty).query(dataset, {}))).toEqual({ code: 'not_ready', text: '还空着' })
  })
})

describe.skipIf(!built)('日线或成分不全时写原因', () => {
  it.each(DATASETS)('%s：连着的日线不到 21 天，写要等回补', async (dataset) => {
    const reason = await reasonOf(tables(buildMatrix(dates, files.slice(-20))).query(dataset, {}))
    expect(reason).toMatchObject({ code: 'not_ready' })
    expect(reason?.text).toContain('不够 21 天')
  })

  it('存档窗口已经补齐，回看开头的日期不再提示等待回补', async () => {
    const query = tables(archive())
    const reason = await reasonOf(query.query('cn.limitLadder', { date: dates[19] }))
    expect(reason?.text).toContain('不够 21 天')
    expect(reason?.text).not.toContain('回补')
    const phase = await query.query('cn.marketPhase', { date: dates[20], days: 60 })
    expect(phase.rows).toHaveLength(1)
    expect(phase.source.incomplete).toContain('1 个交易日')
    expect(phase.source.incomplete).not.toContain('回补')
  })

  it('中间缺一天：只往回看到缺的那天，前面的不接', async () => {
    const holed = files.filter((file) => file.date !== dates[10])
    const table = await tables(buildMatrix(dates, holed)).query('cn.marketPhase', { days: 60 })
    expect(table.rows).toHaveLength(dates.length - 11 - 20)
    expect(table.source.incomplete).toBe('日线存档只够出 14 个交易日，后台还在回补')
  })

  it('成分还没有时照出阶段，主导主线空着', async () => {
    const without = tables(archive(), null)
    const segments = await without.query('cn.phaseSegments', { days: 20 })
    expect(segments.rows.length).toBeGreaterThan(0)
    for (const row of segments.rows as DatasetRow[])
      expect([row.mainlines, row.symbol, row.name]).toEqual([null, null, null])
    expect(segments.source.incomplete).toContain('主导主线先空着')
  })

  it('成分刷新失败时，当天主线仍标出沿用的快照日期', async () => {
    const older = { ...membership, fetchedAt: Date.parse(`${dates.at(-2)}T18:00:00+08:00`) }
    const table = await tables(archive(), older, '超时').query('cn.mainline', {})
    expect(table.source.incomplete).toContain('8 月 14 日')
  })

  it('成分是快照：看往日、看一段时写快照的日子，看快照当天的不写', async () => {
    const note = async (dataset: string, params = {}) =>
      (await tables(archive()).query(dataset, params)).source.incomplete
    expect(await note('cn.mainline')).toBeUndefined()
    expect(await note('cn.mainline', { date: dates.at(-2) })).toBe('成分是 8 月 17 日的快照，往日归属可能漂移')
    expect(await note('cn.mainlineLeaders')).toBe('成分是 8 月 17 日的快照，往日归属可能漂移')
  })
})
