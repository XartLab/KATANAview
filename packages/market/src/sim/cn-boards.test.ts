// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_BOARDS, CN_BREADTH } from '../wire/cn/boards'
import { WireError } from '../wire/protocol'
import { CN_BREADTH_BINS } from '../wire/cn/boards'
import { querySimCnBoards, simBreadthRow, simCnBoardSpecs } from './cn-boards'
import { querySimCnPool } from './cn-pools'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? (error.reason?.code ?? error.code) : 'other'),
  )

describe('模拟板块行情与涨跌分布（#629）', () => {
  it('能力声明两项，编号与真实源一样', () => {
    expect(simCnBoardSpecs().map((spec) => spec.id)).toEqual([CN_BOARDS.id, CN_BREADTH.id])
  })

  it('板块：按涨跌幅从高到低、rank 从 1 起；列和标准定义一一对上；同一天取两次相等', async () => {
    for (const type of ['concept', 'industry']) {
      const table = await querySimCnBoards(clock, 'cn.boards', { type })
      expect(await querySimCnBoards(clock, 'cn.boards', { type })).toEqual(table)
      expect(table.rows.length).toBeGreaterThan(2)
      expect(table.rows.map((row) => row.rank)).toEqual(table.rows.map((_, index) => index + 1))
      const changes = table.rows.map((row) => row.changePercent as number)
      expect([...changes].sort((a, b) => b - a)).toEqual(changes)
      for (const row of table.rows)
        expect(Object.keys(row).sort()).toEqual(CN_BOARDS.fields.map((field) => field.name).sort())
    }
    const concept = await querySimCnBoards(clock, 'cn.boards', { type: 'concept' })
    const industry = await querySimCnBoards(clock, 'cn.boards', { type: 'industry' })
    expect(concept.rows.map((row) => row.name)).toEqual(expect.arrayContaining(['模拟概念 A', '融资融券', 'B股']))
    expect(new Set(industry.rows.map((row) => row.name))).toEqual(new Set(['机器人', '半导体', '模拟行业 C']))
    expect(await reasonOf(querySimCnBoards(clock, 'cn.boards', {}))).toBe('invalid_request')
  })

  it('涨跌分布：一行，列和标准定义一一对上，收盘后描述那天 15:00', async () => {
    const table = await querySimCnBoards(clock, 'cn.breadth', {})
    expect(table.rows).toHaveLength(1)
    expect(table.rows[0].date).toBe('2026-10-22')
    expect(Object.keys(table.rows[0]).sort()).toEqual(CN_BREADTH.fields.map((field) => field.name).sort())
    expect(table.asOf).toBe(utc('2026-10-22T07:00:00'))
    expect(await querySimCnBoards(clock, 'cn.breadth', { date: '2026-10-22' })).toEqual(table)
  })

  it('涨跌分布只有今天：过去是 source_unsupported，明天和 09:25 前是 not_ready，周末是 non_trading_day', async () => {
    expect(await reasonOf(querySimCnBoards(clock, 'cn.breadth', { date: '2026-10-21' }))).toBe('source_unsupported')
    expect(await reasonOf(querySimCnBoards(clock, 'cn.breadth', { date: '2026-10-23' }))).toBe('not_ready')
    const morning = { now: () => utc('2026-10-22T01:00:00') }
    expect(await reasonOf(querySimCnBoards(morning, 'cn.breadth', {}))).toBe('not_ready')
    const saturday = { now: () => utc('2026-10-24T04:00:00') }
    expect(await reasonOf(querySimCnBoards(saturday, 'cn.breadth', {}))).toBe('non_trading_day')
  })

  // 2026-09-30 车道里同一屏上看到的是十一档合计 4746、上涨平盘下跌合计 4760，格里涨停 66 跌停 20、状态条涨停 2 跌停 1（#2204）：
  // 模拟源各算各的。现在分布从一个市场派生，涨停、跌停取池子的只数。
  it('涨跌分布自洽：十一档合计 = 上涨 + 平盘 + 下跌；涨停、跌停等于模拟涨停池、跌停池与市场情绪里的只数（每个交易日）', async () => {
    for (const day of ['2026-09-29', '2026-09-30', '2026-10-08', '2026-10-22']) {
      const at = { now: () => utc(`${day}T12:00:00`) }
      const breadth = (await querySimCnBoards(at, 'cn.breadth', {})).rows[0]
      const bins = CN_BREADTH_BINS.map((bin) => breadth[bin] as number)
      const total = bins.reduce((sum, count) => sum + count, 0)
      expect(total, `${day} 十一档合计`).toBe(
        (breadth.rising as number) + (breadth.unchanged as number) + (breadth.falling as number),
      )
      expect(breadth.rising, `${day} 上涨 = 涨停到 0–3% 四档`).toBe(
        bins.slice(0, 5).reduce((sum, count) => sum + count, 0),
      )
      expect(breadth.unchanged).toBe(breadth.flat)
      const pools = async (dataset: string) => (await querySimCnPool(at, dataset, {})).rows
      expect(breadth.limitUp, `${day} 涨停`).toBe((await pools('cn.limitUp')).length)
      expect(breadth.limitDown, `${day} 跌停`).toBe((await pools('cn.limitDown')).length)
      const sentiment = (await pools('cn.sentiment'))[0]
      expect([breadth.limitUp, breadth.limitDown]).toEqual([sentiment.limitUp, sentiment.limitDown])
    }
  })

  it('涨跌分布每个交易日不同（按日存档的测试要分得出是哪一天），合计不变；车道固定的 2026-09-30 是基准形状 1950 / 160 / 2650', () => {
    const row = (date: string) => simBreadthRow(date)
    expect([row('2026-09-30').rising, row('2026-09-30').unchanged, row('2026-09-30').falling]).toEqual([
      1950, 160, 2650,
    ])
    expect(row('2026-09-29').rising).not.toBe(row('2026-09-30').rising)
    const sum = (date: string) =>
      (row(date).rising as number) + (row(date).unchanged as number) + (row(date).falling as number)
    expect(sum('2026-09-29')).toBe(4760)
    expect(sum('2026-10-08')).toBe(4760)
  })
})
