// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { WireError } from '../wire/protocol'
import { querySimCnBoardIntraday, simBoardSnapshots, simCnBoardIntradaySpecs } from './cn-board-intraday'

const at = (text: string) => Date.parse(`${text}+08:00`)
const clockAt = (text: string) => ({ now: () => at(text) })
const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? error.reason?.code : String(error)),
  )

describe('模拟板块盘中轮动', () => {
  it('能力声明五个数据集', () => {
    expect(simCnBoardIntradaySpecs().map((spec) => spec.id)).toEqual([
      'cn.boardIntraday',
      'cn.boardRotation',
      'cn.boardIntradayRank',
      'cn.boardRelay',
      'cn.boardFlowTrail',
    ])
  })

  it('盘中只给到此刻那一分钟，同一时刻取两次逐项相等', async () => {
    const clock = clockAt('2026-10-22T10:05:30')
    const first = await querySimCnBoardIntraday(clock, 'cn.boardRotation', { type: 'concept' })
    const again = await querySimCnBoardIntraday(clock, 'cn.boardRotation', { type: 'concept' })
    expect(first).toEqual(again)
    expect(first.rows.at(-1)!.clock).toBe('10:05')
    expect(first.rows).toHaveLength(36)
    expect(first.asOf).toBe(at('2026-10-22T10:05:00'))
    expect(first.source.incomplete).toBeUndefined()
  })

  it('全天 242 份快照；领涨梯队在盘中换血（切换走势不全是 0）', async () => {
    const table = await querySimCnBoardIntraday(clockAt('2026-10-22T20:00:00'), 'cn.boardRotation', {
      type: 'concept',
    })
    expect(table.rows).toHaveLength(242)
    expect(Math.max(...table.rows.map((row) => (row.rotation as number | null) ?? 0))).toBeGreaterThan(0.2)
  })

  it('脏点被清理：10:00 的 1700% 不进曲线', async () => {
    const table = await querySimCnBoardIntraday(clockAt('2026-10-22T20:00:00'), 'cn.boardIntraday', {
      type: 'industry',
      by: 'change',
      limit: 20,
    })
    expect(Math.max(...table.rows.map((row) => Math.abs(row.changePercent as number)))).toBeLessThan(30)
    expect(simBoardSnapshots('industry', '2026-10-22', at('2026-10-22T10:00:00')).at(-1)!.rows[5]!.changePercent).toBe(
      1700,
    )
  })

  it('缺快照的板块那一段没有行（曲线要断开）', async () => {
    const table = await querySimCnBoardIntraday(clockAt('2026-10-22T20:00:00'), 'cn.boardIntraday', {
      type: 'concept',
      pin: '鸿蒙',
    })
    const clocks = table.rows.filter((row) => row.name === '鸿蒙').map((row) => row.clock)
    expect(clocks).toContain('10:39')
    expect(clocks).not.toContain('10:40')
    expect(clocks).not.toContain('11:05')
    expect(clocks).toContain('11:06')
  })

  it('开盘前是 not_ready；周末不写日期给上一个交易日；写了非交易日是 non_trading_day', async () => {
    expect(
      await reasonOf(
        querySimCnBoardIntraday(clockAt('2026-10-22T09:29:00'), 'cn.boardRotation', {
          type: 'concept',
          date: '2026-10-22',
        }),
      ),
    ).toBe('not_ready')
    const weekend = await querySimCnBoardIntraday(clockAt('2026-10-24T11:00:00'), 'cn.boardRotation', {
      type: 'concept',
    })
    expect(new Date(weekend.asOf + 8 * 3_600_000).toISOString().slice(0, 16)).toBe('2026-10-23T15:00')
    expect(
      await reasonOf(
        querySimCnBoardIntraday(clockAt('2026-10-24T11:00:00'), 'cn.boardRotation', {
          type: 'concept',
          date: '2026-10-24',
        }),
      ),
    ).toBe('non_trading_day')
  })
})
