// SPDX-License-Identifier: AGPL-3.0-only
// 真实数据的情绪周期、主线、梯队、轮动、成分、异动边缘（#2969）。金样例由 tick-stock-panel 自己的函数算出
// （packages/data-engine/scripts/cycle_golden.py）：十七只票 × 45 天，含 ST、停牌、新股、一字板、炸板、跌停、除权日。
import { existsSync, readFileSync } from 'node:fs'
import { nativeModulePath } from '@katanaview/data-engine'
import { CN_CYCLE_DATASETS } from '@katanaview/market/wire/cn/cycle'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { matrixOf, seeded, shuffled } from '../../dev/day-matrix.ts'
import { createCycleTables } from './cycle-tables.ts'
import type { DayFile } from './day-bars.ts'
import { moveCalendar, writeDay, type Matrix } from './day-matrix.ts'
import { ashareInfo } from './index.ts'
import type { Membership } from './theme-membership.ts'

const built = existsSync(nativeModulePath())
type Window = { value: number; closeness: number }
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
    edge: {
      rows: { symbol: string; windows: Record<'3d' | '10d' | '30d', Window>; max_closeness: number; status: string }[]
    }
    rotation: { dates: string[]; columns: Record<string, [string, number][]>; signals: Record<string, string[]> }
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
const archive = () => matrixOf(dates, files)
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

it('A 股公开数据登记了这八张表', () => {
  const ids = ashareInfo().datasets!.map((spec) => spec.id)
  for (const { id } of CN_CYCLE_DATASETS) expect(ids).toContain(id)
})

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

  it('异动边缘：上榜的票、三个窗口的偏离值与接近度一样', async () => {
    const rows = await rowsOf('cn.abnormalEdge')
    expect(rows.map((row) => [row.symbol, row.status, row.maxCloseness])).toEqual(
      tsp.edge.rows.map((row) => [ref(row.symbol), row.status, row.max_closeness]),
    )
    for (const [at, row] of rows.entries()) {
      const windows = tsp.edge.rows[at]!.windows
      expect([row.deviate3, row.deviate10, row.deviate30], String(row.symbol)).toEqual([
        windows['3d'].value,
        windows['10d'].value,
        windows['30d'].value,
      ])
      expect([row.closeness3, row.closeness10, row.closeness30]).toEqual([
        windows['3d'].closeness,
        windows['10d'].closeness,
        windows['30d'].closeness,
      ])
    }
  })

  it('板块轮动：每天的平均涨幅、名次与信号一样', async () => {
    const rows = await rowsOf('cn.boardRankRotation', { days: 12 })
    const days = [...tsp.rotation.dates].reverse()
    const { columns } = tsp.rotation
    for (const row of rows) {
      const cells = days.map((day) => {
        const at = columns[day]!.findIndex(([name]) => name === row.member)
        return [at + 1, columns[day]![at]![1]] as const
      })
      expect(JSON.parse(String(row.ranks)), String(row.member)).toEqual(cells.map(([rank]) => rank))
      // 每只票的涨跌幅先取到万分之一再平均，跟不取整的差不到半个万分点。
      for (const [at, pct] of (JSON.parse(String(row.pcts)) as number[]).entries())
        expect(Math.abs(pct - cells[at]![1])).toBeLessThan(0.0001)
    }
    const SIGNAL = { persistent_leaders: 'persistent', institutional: 'institutional' } as const
    for (const [theirs, mine] of Object.entries(SIGNAL))
      expect(
        new Set(rows.filter((row) => String(row.signals).split(',').includes(mine)).map((row) => row.member)),
      ).toEqual(new Set(tsp.rotation.signals[theirs]!))
  })
})

describe.skipIf(!built)('真实存档上的几处定法', () => {
  it('ST 按那天的简称判涨跌停（PIT）：那天还没戴帽的，后来改名 ST 不改写往日', async () => {
    // 2026-07-06 前主板 ST 是 5%：22 个交易日到 07-03，最后一天涨 5%；07-06 又存了一天。
    const calendar: string[] = []
    for (let at = Date.parse('2026-06-03'); calendar.length < 24; at += 86_400_000)
      if (![0, 6].includes(new Date(at).getUTCDay())) calendar.push(new Date(at).toISOString().slice(0, 10))
    const day = '2026-07-03'
    const query = async (nameOn: (date: string) => string) =>
      (
        await tables(
          matrixOf(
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

  it('题材成分：停牌的涨跌幅与成交额是空的、排最后；没有这个板块写原因', async () => {
    const halted = dates[26]!
    const rows = await rowsOf('cn.themeMembers', { board: '机器人', date: halted })
    expect(rows.at(-1)).toMatchObject({ symbol: '000001.XSHE', change: null, amount: null, boards: 0 })
    expect(rows.slice(0, -1).every((row) => typeof row.change === 'number')).toBe(true)
    expect((await rowsOf('cn.themeMembers', { board: '自动化设备' })).map((row) => row.symbol)).toEqual(['600001.XSHG'])
    expect(await rowsOf('cn.themeMembers')).toEqual([])
    expect(await reasonOf(rowsOf('cn.themeMembers', { board: '不存在' }))).toEqual({
      code: 'source_unsupported',
      text: '东方财富的概念与行业里没有「不存在」',
    })
  })

  it('同一版存档同一组参数只算一次', async () => {
    const query = tables(archive())
    const first = (await query.query('cn.limitLadder', {})).rows
    expect((await query.query('cn.limitLadder', { date: LAST })).rows).toEqual(first)
    expect((await query.query('cn.limitLadder', {})).rows).toBe(first)
  })
})

describe.skipIf(!built)('存档一天一天补，用的一直是同一份（#2973）', () => {
  const QUERIES: [string, Record<string, unknown>][] = [
    ['cn.marketPhase', { days: 60 }],
    ['cn.phaseSegments', { days: 60, minMembers: 4, maxMembers: 16 }],
    ['cn.limitLadder', { direction: 'up' }],
    ['cn.limitLadder', { direction: 'down' }],
    ['cn.mainline', { minMembers: 4, maxMembers: 16 }],
    ['cn.mainlineLeaders', { days: 20, minMembers: 4, maxMembers: 16 }],
    ['cn.boardRankRotation', { days: 12 }],
    ['cn.themeMembers', { board: '机器人' }],
    ['cn.abnormalEdge', {}],
  ]
  /** 每张表的数，出不来的是原因。 */
  const answers = (from: ReturnType<typeof tables>) =>
    Promise.all(
      QUERIES.map(([dataset, params]) =>
        from.query(dataset, params).then(
          ({ asOf, source, rows }) => ({ dataset, asOf, source, rows }),
          (error: WireError) => ({ dataset, reason: error.reason }),
        ),
      ),
    )
  const rebuilt = (calendar: readonly string[], stored: readonly DayFile[]) =>
    answers(tables(matrixOf(calendar, stored)))
  /** 最后一天之后又过了一天：收盘都涨停，简称照旧。 */
  const NEXT = '2026-08-18'
  const next: DayFile = {
    date: NEXT,
    rows: files.at(-1)!.rows.map(([ref, name, , , , close]) => {
      const up = Math.round(close * (ref.startsWith('3') || ref.startsWith('688') ? 120 : 110)) / 100
      return [ref, name, up, up, up, up, close, 1000, 10_000]
    }),
    indices: files.at(-1)!.indices!.map(([ref, close]) => [ref, close * 1.01, close]),
  }

  it('随机次序补，每一步八张表都跟整份重做的一模一样', { timeout: 60_000 }, async () => {
    const random = seeded(7)
    // 先补后 30 天、再往回补，够 21 天的步数才多。
    const order = [...shuffled(files.slice(15), random), ...shuffled(files.slice(0, 15), random)]
    const matrix = matrixOf(dates, [])
    const grown = tables(matrix)
    let ready = 0
    for (const [count, file] of order.entries()) {
      writeDay(matrix, file)
      const got = await answers(grown)
      expect(got, `补到第 ${count + 1} 个：${file.date}`).toEqual(await rebuilt(dates, order.slice(0, count + 1)))
      if ('rows' in got[0]!) ready++
    }
    expect(ready).toBeGreaterThan(15)
  })

  it('重写一天、日历前移再补一天：每张表的数都跟着变，变成整份重做的那样', async () => {
    const matrix = archive()
    const grown = tables(matrix)
    const first = await answers(grown)
    const rewritten = [...files.slice(0, -1), { ...next, date: LAST }]
    writeDay(matrix, rewritten.at(-1)!)
    const second = await answers(grown)
    expect(second).toEqual(await rebuilt(dates, rewritten))
    moveCalendar(matrix, [...dates.slice(1), NEXT])
    writeDay(matrix, next)
    const third = await answers(grown)
    expect(third).toEqual(await rebuilt([...dates.slice(1), NEXT], [...rewritten.slice(1), next]))
    for (const at of QUERIES.keys()) {
      // 跌停那张在收盘全涨停的日子本来就没有行可变，看它是空的。
      expect(second[at], QUERIES[at]![0]).not.toEqual(first[at])
      expect(third[at], QUERIES[at]![0]).not.toEqual(second[at])
    }
  })

  it('算到一半日历前移、又来一天：在算的那几张给的是原来那一版的数，不掺新的；下一次问就是新的', async () => {
    const calendar = [...dates.slice(1), NEXT]
    const before = await rebuilt(dates, files)
    const after = await rebuilt(calendar, [...files.slice(1), next])
    // 改动落在取矩阵、摆 Rust 那份、线程池里算的各个空当上。
    for (let hops = 0; hops < 12; hops++) {
      const matrix = archive()
      const grown = tables(matrix)
      const running = answers(grown)
      for (let hop = 0; hop < hops; hop++) await Promise.resolve()
      moveCalendar(matrix, calendar)
      writeDay(matrix, next)
      const later = answers(grown)
      for (const [at, table] of (await running).entries())
        expect([before[at], after[at]], `隔 ${hops} 步：${table.dataset}`).toContainEqual(table)
      if (hops === 11) expect(await running).toEqual(before)
      expect(await later).toEqual(after)
    }
  })
})

describe.skipIf(!built)('没有数、数不全时写原因', () => {
  const DATASETS = CN_CYCLE_DATASETS.map(({ id }) => id)

  it.each(DATASETS)('%s：日线存档还空着，原样给 not_ready', async (dataset) => {
    const empty = async () => {
      throw new WireError('source_error', '还空着', { code: 'not_ready', text: '还空着' })
    }
    expect(await reasonOf(tables(empty).query(dataset, {}))).toEqual({ code: 'not_ready', text: '还空着' })
  })

  it.each(DATASETS)('%s：连着的日线不到 21 天，写要等回补', async (dataset) => {
    const reason = await reasonOf(tables(matrixOf(dates, files.slice(-20))).query(dataset, {}))
    expect(reason).toMatchObject({ code: 'not_ready' })
    expect(reason?.text).toContain('不够 21 天')
  })

  it('中间缺一天：只往回看到缺的那天，前面的不接', async () => {
    const holed = files.filter((file) => file.date !== dates[10])
    const table = await tables(matrixOf(dates, holed)).query('cn.marketPhase', { days: 60 })
    expect(table.rows).toHaveLength(dates.length - 11 - 20)
    expect(table.source.incomplete).toBe('日线存档只够出 14 个交易日，后台还在回补')
  })

  it('要的那天：休市、还没出、没存到、太早，各写各的', async () => {
    const query = (date: string, matrix = archive()) => reasonOf(tables(matrix).query('cn.limitLadder', { date }))
    expect(await query('2026-08-16')).toMatchObject({ code: 'non_trading_day' })
    expect(await query('2026-08-18')).toEqual({ code: 'not_ready', text: '2026-08-18 的日线收盘后 17:30 起才有' })
    expect(
      await query(
        dates.at(-2)!,
        matrixOf(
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

  it('成分还没有：主线、轮动、成分给原因，阶段段照出、主导主线空着；取失败写失败的原因', async () => {
    const without = tables(archive(), null)
    for (const dataset of ['cn.mainline', 'cn.mainlineLeaders', 'cn.boardRankRotation', 'cn.themeMembers'])
      expect(await reasonOf(without.query(dataset, {})), dataset).toEqual({
        code: 'not_ready',
        text: '板块成分还在取（23 页，约两分钟）',
      })
    const segments = await without.query('cn.phaseSegments', { days: 20 })
    expect(segments.rows.length).toBeGreaterThan(0)
    for (const row of segments.rows as DatasetRow[])
      expect([row.mainlines, row.symbol, row.name]).toEqual([null, null, null])
    expect(segments.source.incomplete).toContain('主导主线先空着')
    const failed = await reasonOf(tables(archive(), null, '超时').query('cn.mainline', {}))
    expect(failed?.text).toBe('板块成分没取全，后台会再取（超时）')
  })

  it('成分是快照：看往日、看一段时写快照的日子，看快照当天的不写', async () => {
    const note = async (dataset: string, params = {}) =>
      (await tables(archive()).query(dataset, params)).source.incomplete
    expect(await note('cn.mainline')).toBeUndefined()
    expect(await note('cn.mainline', { date: dates.at(-2) })).toBe('成分是 8 月 17 日的快照，往日归属可能漂移')
    expect(await note('cn.boardRankRotation')).toBe('成分是 8 月 17 日的快照，往日归属可能漂移')
  })

  it('缺一只基准指数：那块板的票没有偏离值、不列，表里写缺哪只，别的板照算', async () => {
    const lacking = files.map((file) => ({
      ...file,
      indices: file.indices!.filter(([symbol]) => symbol !== '899050.BJSE'),
    }))
    const table = await tables(matrixOf(dates, lacking)).query('cn.abnormalEdge', {})
    expect(table.rows.some((row) => row.board === 'bse')).toBe(false)
    expect(table.rows).toHaveLength(tsp.edge.rows.length - 1)
    expect(table.source.incomplete).toContain('北证 50（北交所）')
    expect((await tables(archive()).query('cn.abnormalEdge', {})).source.incomplete).toBeUndefined()
  })
})
