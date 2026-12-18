// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { nativeModulePath } from '@katanaview/data-engine'
import { CN_ABNORMAL_EDGE, CN_MAINLINE, CN_MARKET_PHASE } from '@katanaview/market/wire/cn/cycle'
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

  it('异动边缘：缺的窗口是 null，不是没有这一列', async () => {
    const table = await querySimCnCycle(clock, 'cn.abnormalEdge', {})
    expect(table.rows).toHaveLength(200)
    expect(table.rows.some((row) => row.deviate30 === null)).toBe(true)
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names(CN_ABNORMAL_EDGE.fields))
  })
})
