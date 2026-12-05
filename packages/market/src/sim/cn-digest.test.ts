// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { querySimCnDigest, simCnDigestSpecs } from './cn-digest'
import { CN_DAILY_DIGEST } from '../wire/cn/digest'

// 2026-12-04（周五）北京时间 20:00：当天已收盘。
const clock = { now: () => Date.parse('2026-12-04T12:00:00Z') }

describe('模拟每日数据汇总', () => {
  it('能力声明与标准定义一致；默认 20 行，最后一行是最近一个已收盘的交易日', async () => {
    expect(simCnDigestSpecs().map((spec) => spec.id)).toEqual([CN_DAILY_DIGEST.id])
    const table = await querySimCnDigest(clock, {})
    expect(table.rows).toHaveLength(20)
    expect(table.rows.at(-1)!.date).toBe('2026-12-04')
    const names = CN_DAILY_DIGEST.fields.map((field) => field.name).toSorted()
    for (const row of table.rows) expect(Object.keys(row).toSorted()).toEqual(names)
  })

  it('PIT：选往日时最后一行就是那天，没有那天之后的日子；同一天取两次逐项相等', async () => {
    const table = await querySimCnDigest(clock, { date: '2026-11-20', days: 60 })
    expect(table.rows.at(-1)!.date).toBe('2026-11-20')
    expect(table.rows.every((row) => (row.date as string) <= '2026-11-20')).toBe(true)
    expect(await querySimCnDigest(clock, { date: '2026-11-20', days: 60 })).toEqual(table)
  })

  it('今昨对比要的两天都有数；更早的日子有整天缺档与没有温度存档的，写原因', async () => {
    const two = await querySimCnDigest(clock, { days: 2 })
    for (const row of two.rows) {
      expect(row.limitUp).not.toBeNull()
      expect(row.emotionScore).not.toBeNull()
    }
    const long = await querySimCnDigest(clock, { days: 120 })
    const gap = long.rows.find((row) => row.limitUp === null)
    expect(gap?.missing).toMatch(/gap/)
    expect(long.rows[0]!.emotionScore).toBeNull()
    expect(long.rows[0]!.missing).toMatch(/sentiment score/)
  })
})
