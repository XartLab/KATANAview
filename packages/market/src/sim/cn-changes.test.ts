// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_CHANGES } from '../wire/cn/changes'
import { WireError } from '../wire/protocol'
import { querySimCnChanges, simCnChangesSpecs } from './cn-changes'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? error.code : 'other'),
  )

describe('模拟盘口异动（#630）', () => {
  it('能力声明一项，编号与真实源一样', () => {
    expect(simCnChangesSpecs().map((spec) => spec.id)).toEqual([CN_CHANGES.id])
  })

  it('收盘后有全天十条，最新的在前；列和标准定义一一对上；两组都有；同一刻取两次相等', async () => {
    const table = await querySimCnChanges(clock, 'cn.changes', {})
    expect(table.rows).toHaveLength(10)
    expect(await querySimCnChanges(clock, 'cn.changes', {})).toEqual(table)
    const times = table.rows.map((row) => row.time as number)
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    expect(times[0]).toBe(utc('2026-10-22T06:30:00'))
    expect(new Set(table.rows.map((row) => row.group))).toEqual(new Set(['volume', 'price']))
    for (const row of table.rows) {
      expect(Object.keys(row).sort()).toEqual(CN_CHANGES.fields.map((field) => field.name).sort())
      expect(row.symbol).toMatch(/\.(XSHG|XSHE|BJSE)$/)
    }
    expect(table.asOf).toBe(utc('2026-10-22T07:00:00'))
  })

  it('按类型多选筛；盘中只有到了时刻的；09:15 前和周末是上一个交易日的', async () => {
    const volume = await querySimCnChanges(clock, 'cn.changes', { types: ['large_buy', 'large_sell'] })
    expect(volume.rows.map((row) => row.type)).toEqual(['large_sell', 'large_buy'])
    expect(volume.rows.every((row) => typeof row.amount === 'number')).toBe(true)
    const morning = await querySimCnChanges({ now: () => utc('2026-10-22T01:50:00') }, 'cn.changes', {})
    expect(morning.rows.map((row) => row.type)).toEqual(['large_buy', 'rocket_launch', 'auction_up'])
    const early = await querySimCnChanges({ now: () => utc('2026-10-22T00:30:00') }, 'cn.changes', {})
    expect(early.rows[0].time).toBe(utc('2026-10-21T06:30:00'))
    const saturday = await querySimCnChanges({ now: () => utc('2026-10-24T04:00:00') }, 'cn.changes', {})
    expect(saturday.rows[0].time).toBe(utc('2026-10-23T06:30:00'))
    expect(await codeOf(querySimCnChanges(clock, 'cn.changes', { types: ['nope'] }))).toBe('invalid_request')
  })
})
