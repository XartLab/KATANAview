// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { nativeModulePath } from '@katanaview/data-engine'
import {
  CN_ABNORMAL_EDGE,
  CN_BOARD_RANK_ROTATION,
  CN_THEME_MEMBERS,
  CN_LIMIT_LADDER,
  CN_MAINLINE,
  CN_MAINLINE_LEADERS,
  CN_MARKET_PHASE,
  CN_PHASE_SEGMENTS,
} from '@katanaview/market/wire/cn/cycle'
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnCycle } from './sim-ashare-cycle.ts'

// 计算在 data-engine 的原生模块里；没编出来时跳过（同 data-engine 的 index.test.ts，CI 的产物见 #2501）。
const built = existsSync(nativeModulePath())
const clock = { now: () => Date.parse('2026-12-18T07:30:00Z') }
const names = (fields: readonly { name: string }[]) => fields.map((field) => field.name).sort()

describe.skipIf(!built)('模拟行情的情绪周期、主线、异动边缘', () => {
  it('情绪周期：最近 days 个交易日，最后一天是联动的交易日，每行字段齐', async () => {
    const table = await querySimCnCycle(clock, 'cn.marketPhase', { days: 30, date: '2026-12-17' })
    expect(table.rows).toHaveLength(30)
    expect(table.rows.at(-1)?.date).toBe('2026-12-17')
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_MARKET_PHASE.fields))
  })

  it('主线：最多 30 行、名次从 1 起，龙头写成 symbol 与 name', async () => {
    const table = await querySimCnCycle(clock, 'cn.mainline', { kind: 'industry' })
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.rows.length).toBeLessThanOrEqual(30)
    expect(table.rows[0]).toMatchObject({ rank: 1 })
    expect(Object.keys(table.rows[0]!).sort()).toEqual(names(CN_MAINLINE.fields))
  })

  it('阶段段：天数加起来是窗口长，每段的下一段阶段接得上', async () => {
    const table = await querySimCnCycle(clock, 'cn.phaseSegments', { days: 60 })
    expect(table.rows.reduce((sum, row) => sum + Number(row.days), 0)).toBe(60)
    table.rows.slice(0, -1).forEach((row, i) => expect(row.nextPhase).toBe(table.rows[i + 1]!.phase))
    expect(table.rows.at(-1)?.nextPhase).toBeNull()
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_PHASE_SEGMENTS.fields))
  })

  it('主线排行：当第一的天数不超过窗口', async () => {
    const table = await querySimCnCycle(clock, 'cn.mainlineLeaders', { days: 20 })
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.rows.reduce((sum, row) => sum + Number(row.top1Days), 0)).toBeLessThanOrEqual(20)
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_MAINLINE_LEADERS.fields))
  })

  it('连跌梯队：只有跌停、翘板、止跌三种状态，从高档到低档', async () => {
    const table = await querySimCnCycle(clock, 'cn.limitLadder', { direction: 'down' })
    expect(table.rows.length).toBeGreaterThan(0)
    expect(new Set(table.rows.map((row) => row.status))).toEqual(new Set(['limit_down', 'recovery', 'failed']))
    const tiers = table.rows.map((row) => Number(row.boards))
    expect(tiers).toEqual([...tiers].sort((a, b) => b - a))
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_LIMIT_LADDER.fields))
  })

  it('板块轮动：每个成员一行、按最新名次排；点一个板块看成分', async () => {
    const table = await querySimCnCycle(clock, 'cn.boardRankRotation', { days: 12 })
    const ranks = table.rows.map((row) => Number(row.latestRank))
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_BOARD_RANK_ROTATION.fields))
    const members = await querySimCnCycle(clock, 'cn.themeMembers', { board: String(table.rows[0]!.member) })
    expect(members.rows.length).toBeGreaterThan(0)
    for (const row of members.rows) expect(Object.keys(row).sort()).toEqual(names(CN_THEME_MEMBERS.fields))
    expect((await querySimCnCycle(clock, 'cn.themeMembers', {})).rows).toEqual([])
    await expect(querySimCnCycle(clock, 'cn.themeMembers', { board: '没有的板块' })).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })

  it('异动边缘：最多 200 行、按接近度从高到低，每行字段齐', async () => {
    const table = await querySimCnCycle(clock, 'cn.abnormalEdge', {})
    expect(table.rows.length).toBeLessThanOrEqual(200)
    const closeness = table.rows.map((row) => Number(row.maxCloseness))
    expect(closeness).toEqual([...closeness].sort((a, b) => b - a))
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_ABNORMAL_EDGE.fields))
  })
})
