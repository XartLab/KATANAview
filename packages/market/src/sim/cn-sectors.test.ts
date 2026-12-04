// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_BOARD_LEADERS, CN_BOARD_ROTATION } from '../wire/cn/sectors'
import { querySimCnSectors, simCnSectorSpecs } from './cn-sectors'

/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => Date.parse('2026-10-22T12:00:00Z') }
const names = (definition: { fields: readonly { name: string }[] }) =>
  definition.fields.map((field) => field.name).sort()

describe('模拟板块分析（#2645）', () => {
  it('能力声明两项', () => {
    expect(simCnSectorSpecs().map((spec) => spec.id)).toEqual(['cn.boardRotation', 'cn.boardLeaders'])
  })

  it('轮动矩阵：默认 12 个交易日、每天 12 个板块，列与定义对上；排名天天在变', async () => {
    const table = await querySimCnSectors(clock, 'cn.boardRotation', { type: 'industry' })
    const dates = [...new Set(table.rows.map((row) => row.date))]
    expect(dates).toHaveLength(12)
    expect(dates.at(-1)).toBe('2026-10-22')
    expect(table.rows).toHaveLength(144)
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_BOARD_ROTATION))
    const firsts = new Set(table.rows.filter((row) => row.rank === 1).map((row) => row.name))
    expect(firsts.size).toBeGreaterThan(1)
    expect((await querySimCnSectors(clock, 'cn.boardRotation', { type: 'industry', days: '7' })).rows).toHaveLength(84)
  })

  it('板块龙头：按龙头分从高到低，列与定义对上；没选板块是空表', async () => {
    const table = await querySimCnSectors(clock, 'cn.boardLeaders', { board: '机器人' })
    expect(table.rows.length).toBeGreaterThan(0)
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_BOARD_LEADERS))
    const scores = table.rows.map((row) => row.leaderScore as number)
    expect([...scores].sort((a, b) => b - a)).toEqual(scores)
    expect((await querySimCnSectors(clock, 'cn.boardLeaders', { board: '' })).rows).toEqual([])
  })
})
