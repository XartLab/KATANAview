// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_SNAPSHOT } from '../wire/cn/market'
import { WireError } from '../wire/protocol'
import { querySimCnSnapshot, simCnSnapshotSpecs } from './cn-snapshot'

/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => Date.parse('2026-10-22T12:00:00Z') }

describe('模拟全市场快照（#464）', () => {
  it('能力声明是 cn.snapshot，列和标准定义一一对上；同一时刻取两次逐项相等', async () => {
    expect(simCnSnapshotSpecs().map((spec) => spec.id)).toEqual(['cn.snapshot'])
    const first = await querySimCnSnapshot(clock, {})
    expect(await querySimCnSnapshot(clock, {})).toEqual(first)
    expect(first.rows.length).toBeGreaterThan(3)
    const names = CN_SNAPSHOT.fields.map((field) => field.name).sort()
    for (const row of first.rows) expect(Object.keys(row).sort()).toEqual(names)
    // 模拟 A 股的品种 id 是「代码.场所」；有行情的涨跌幅是数。
    expect(first.rows.every((row) => /^\d{6}\.(XSHG|XSHE|BJSE)$/.test(String(row.symbol)))).toBe(true)
    expect(first.rows.some((row) => typeof row.changePercent === 'number')).toBe(true)
  })

  it('venue 只留那个交易所的；认不得的参数是 invalid_request', async () => {
    const all = await querySimCnSnapshot(clock, {})
    const bse = await querySimCnSnapshot(clock, { venue: 'BJSE' })
    expect(bse.rows.length).toBe(1)
    expect(bse.rows.length).toBeLessThan(all.rows.length)
    await expect(querySimCnSnapshot(clock, { venue: 'XNYS' })).rejects.toBeInstanceOf(WireError)
  })
})
