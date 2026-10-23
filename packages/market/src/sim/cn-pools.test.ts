// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_POOLS } from '../wire/cn/pools'
import { WireError } from '../wire/protocol'
import { querySimCnPool, simCnPoolSpecs } from './cn-pools'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? (error.reason?.code ?? error.code) : 'other'),
  )

describe('模拟涨停四池（#627）', () => {
  it('能力声明四项，编号与真实源一样', () => {
    expect(simCnPoolSpecs().map((spec) => spec.id)).toEqual(CN_POOLS.map((definition) => definition.id))
  })

  it('每个池的列和标准定义一一对上；同一天取两次逐项相等；品种是模拟 A 股', async () => {
    for (const definition of CN_POOLS) {
      const first = await querySimCnPool(clock, definition.id, { date: '2026-10-22' })
      const again = await querySimCnPool(clock, definition.id, {})
      expect(again).toEqual(first)
      expect(first.rows.length).toBeGreaterThan(0)
      for (const row of first.rows) {
        expect(Object.keys(row).sort()).toEqual(definition.fields.map((field) => field.name).sort())
        expect(row.symbol).toMatch(/@sim$/)
      }
    }
  })

  it('收盘后的表描述那天 15:00；周末是 non_trading_day，明天和当天 09:25 前是 not_ready', async () => {
    expect((await querySimCnPool(clock, 'cn.limitUp', {})).asOf).toBe(utc('2026-10-22T07:00:00'))
    expect(await reasonOf(querySimCnPool(clock, 'cn.limitUp', { date: '2026-10-18' }))).toBe('non_trading_day')
    expect(await reasonOf(querySimCnPool(clock, 'cn.limitUp', { date: '2026-10-23' }))).toBe('not_ready')
    const morning = { now: () => utc('2026-10-22T01:00:00') }
    expect(await reasonOf(querySimCnPool(morning, 'cn.broken', {}))).toBe('not_ready')
    expect(await reasonOf(querySimCnPool(clock, 'cn.limitUp', { date: 'x' }))).toBe('invalid_request')
  })
})
