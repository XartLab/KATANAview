// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_INDICES, CN_SNAPSHOT } from '../wire/cn/market'
import { WireError } from '../wire/protocol'
import { querySimCnSnapshot, simCnIndexRows, simCnSnapshotSpecs } from './cn-snapshot'

/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => Date.parse('2026-10-22T12:00:00Z') }

describe('模拟全市场快照（#464）', () => {
  it('能力声明是 cn.snapshot 与 cn.indices，列和标准定义一一对上；同一时刻取两次逐项相等', async () => {
    expect(simCnSnapshotSpecs().map((spec) => spec.id)).toEqual(['cn.snapshot', 'cn.indices'])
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

  it('主要指数：九只、列照标准定义、同一天逐项相等、换一天涨跌幅会变，都在正负 2% 以内', async () => {
    const table = await querySimCnSnapshot(clock, {}, CN_INDICES.id)
    expect(table.dataset).toBe('cn.indices')
    expect(table.rows).toHaveLength(9)
    const names = CN_INDICES.fields.map((field) => field.name).sort()
    for (const row of table.rows) expect(Object.keys(row).sort()).toEqual(names)
    expect(table.rows).toEqual(simCnIndexRows(clock.now()))
    const next = simCnIndexRows(clock.now() + 86_400_000)
    expect(next.map((row) => row.changePercent)).not.toEqual(table.rows.map((row) => row.changePercent))
    for (const row of [...table.rows, ...next]) expect(Math.abs(Number(row.changePercent))).toBeLessThanOrEqual(2)
    await expect(querySimCnSnapshot(clock, { venue: 'XSHG' }, CN_INDICES.id)).rejects.toBeInstanceOf(WireError)
  })

  it('写了交易日是那天的日 K（#2755）：跟那天不写日期时给的一样；没到、休市说原因', async () => {
    const day = await querySimCnSnapshot(clock, { date: '2026-10-21' }, CN_INDICES.id)
    expect(day.rows).toEqual(simCnIndexRows(Date.parse('2026-10-21T07:00:00Z')))
    expect(day.asOf).toBe(Date.parse('2026-10-21T15:00:00+08:00'))
    const code = (date: string) =>
      querySimCnSnapshot(clock, { date }, CN_INDICES.id).then(
        () => null,
        (error: unknown) => (error instanceof WireError ? error.reason?.code : 'other'),
      )
    expect(await code('2026-10-23')).toBe('not_ready')
    expect(await code('2026-10-18')).toBe('non_trading_day')
  })
})
