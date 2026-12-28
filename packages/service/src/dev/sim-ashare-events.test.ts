// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { hasNativeEngine } from '@katanaview/data-engine'
import { querySimCnEvents } from './sim-ashare-events.ts'

// 锚定 2026-12-08（周二）：本周 12-07..12-11，下周 12-14..12-18，本周六是 12-12。
const clock = { now: () => Date.parse('2026-12-08T10:00:00+08:00') }

describe.skipIf(!hasNativeEngine())('模拟 A 股事件日历', () => {
  it('五类都有；本周六的解禁顺延到下周一；同一只票同日几件事；一只票几类事；下周三 30 条解禁', async () => {
    const { rows } = await querySimCnEvents(clock, 'cn.events', {})
    expect(new Set(rows.map((row) => row.category))).toEqual(
      new Set(['unlock', 'ipo', 'dividend', 'earnings', 'suspension']),
    )
    const shifted = rows.filter((row) => row.shifted)
    expect(shifted.map((row) => [row.kind, row.date, row.tradeDate])).toEqual([
      ['unlock', '2026-12-12', '2026-12-14'],
      ['earnings', '2026-12-12', '2026-12-14'],
    ])
    const star = rows.filter((row) => row.symbol === '689990.XSHG' && row.tradeDate === '2026-12-08')
    expect(star.map((row) => row.kind)).toEqual(['unlock', 'earnings'])
    const st = new Set(rows.filter((row) => row.symbol === '004997.XSHE').map((row) => row.category))
    expect(st).toEqual(new Set(['dividend', 'suspension']))
    expect(rows.filter((row) => row.tradeDate === '2026-12-16' && row.category === 'unlock')).toHaveLength(30)
    expect(rows.some((row) => row.category === 'unlock' && row.ratio === null && row.tier === null)).toBe(true)
  })

  it('同一锚定日取两次逐项相等；写了日子按那一天的两周排', async () => {
    const a = await querySimCnEvents(clock, 'cn.events', { date: '2026-12-15' })
    const b = await querySimCnEvents(clock, 'cn.events', { date: '2026-12-15' })
    expect(a.rows).toEqual(b.rows)
    expect(a.rows.every((row) => String(row.tradeDate) >= '2026-12-14' && String(row.tradeDate) <= '2026-12-27')).toBe(
      true,
    )
  })

  it('参数不对抛 invalid_request', async () => {
    await expect(querySimCnEvents(clock, 'cn.events', { date: '12/08' })).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })
})
