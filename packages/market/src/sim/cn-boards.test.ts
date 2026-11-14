// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_BOARDS, CN_BREADTH } from '../wire/cn/boards'
import { WireError } from '../wire/protocol'
import { querySimCnBoards, simCnBoardSpecs } from './cn-boards'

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

  it('板块：概念、行业各三个，按涨跌幅从高到低、rank 从 1 起；列和标准定义一一对上；同一天取两次相等', async () => {
    for (const type of ['concept', 'industry']) {
      const table = await querySimCnBoards(clock, 'cn.boards', { type })
      expect(await querySimCnBoards(clock, 'cn.boards', { type })).toEqual(table)
      expect(table.rows.map((row) => row.rank)).toEqual([1, 2, 3])
      const changes = table.rows.map((row) => row.changePercent as number)
      expect([...changes].sort((a, b) => b - a)).toEqual(changes)
      for (const row of table.rows)
        expect(Object.keys(row).sort()).toEqual(CN_BOARDS.fields.map((field) => field.name).sort())
    }
    const concept = await querySimCnBoards(clock, 'cn.boards', { type: 'concept' })
    const industry = await querySimCnBoards(clock, 'cn.boards', { type: 'industry' })
    expect(concept.rows.every((row) => String(row.name).includes('concept'))).toBe(true)
    expect(new Set(industry.rows.map((row) => row.name))).toEqual(
      new Set(['Robotics', 'Semiconductors', 'Simulated industry C']),
    )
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
})
