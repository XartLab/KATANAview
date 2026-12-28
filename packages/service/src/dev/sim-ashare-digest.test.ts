// SPDX-License-Identifier: AGPL-3.0-only
import { hasNativeEngine } from '@katanaview/data-engine'
import { CN_CLOSE_COMPARE, CN_COMPARE_KEYS, CN_DAILY_DIGEST } from '@katanaview/market/wire/cn/digest'
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnDigest, simCnDigestSpecs } from './sim-ashare-digest.ts'

// 2026-12-04（周五）北京时间 20:00：当天已收盘。
const clock = { now: () => Date.parse('2026-12-04T12:00:00Z') }
const digest = (params: Record<string, unknown>) => querySimCnDigest(clock, CN_DAILY_DIGEST.id, params)

describe.skipIf(!hasNativeEngine())('模拟每日数据汇总与今昨对比', () => {
  it('能力声明与标准定义一致；默认 20 行，最后一行是最近一个已收盘的交易日，列齐全', async () => {
    expect(simCnDigestSpecs().map((spec) => spec.id)).toEqual([CN_DAILY_DIGEST.id, CN_CLOSE_COMPARE.id])
    const table = await digest({})
    expect(table.rows).toHaveLength(20)
    expect(table.rows.at(-1)!.date).toBe('2026-12-04')
    const names = CN_DAILY_DIGEST.fields.map((field) => field.name).sort()
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names)
  })

  it('PIT：选往日时最后一行就是那天；同一天取两次逐项相等', async () => {
    const table = await digest({ date: '2026-11-20', days: 60 })
    expect(table.rows.at(-1)!.date).toBe('2026-11-20')
    expect(table.rows.every((row) => (row.date as string) <= '2026-11-20')).toBe(true)
    expect(await digest({ date: '2026-11-20', days: 60 })).toEqual(table)
  })

  it('更早的日子有整天缺档与没有温度存档的，写原因', async () => {
    const long = await digest({ days: 120 })
    expect(long.rows.find((row) => row.limitUp === null)?.missing).toMatch(/gap/)
    expect(long.rows[0]!.emotionScore).toBeNull()
    expect(long.rows[0]!.missing).toMatch(/sentiment score/)
  })

  it('今昨对比：12 项、两天都有数时每项都有结论，跟汇总最后两行对得上', async () => {
    const compare = await querySimCnDigest(clock, CN_CLOSE_COMPARE.id, {})
    expect(compare.rows.map((row) => row.key)).toEqual([...CN_COMPARE_KEYS])
    expect(compare.rows.every((row) => row.verdict !== null)).toBe(true)
    const [before, today] = (await digest({ days: 2 })).rows
    const limitUp = compare.rows.find((row) => row.key === 'limitUp')!
    expect([limitUp.today, limitUp.before, limitUp.date, limitUp.beforeDate]).toEqual([
      today!.limitUp,
      before!.limitUp,
      today!.date,
      before!.date,
    ])
  })
})
