// SPDX-License-Identifier: AGPL-3.0-only
// 模拟封板盘口：一百只以上、最坏情况都在、时间的纯函数、往日写 historical。
import { describe, expect, it } from 'vite-plus/test'
import { hasNativeEngine } from '@katanaview/data-engine'
import { querySimCnSeals } from './sim-ashare-seals.ts'

const at = (text: string) => ({ now: () => Date.parse(`${text}+08:00`) })
/** 2026-12-07 星期一。 */
const MON = '2026-12-07'

describe.skipIf(!hasNativeEngine())('模拟封板盘口', () => {
  it('收盘后：一百只以上的涨停池，真封、假封、待定（停牌、没取到）、骤减、炸板、回封、翘板都有', async () => {
    const table = await querySimCnSeals(at(`${MON}T15:30:00`), {})
    const up = table.rows.filter((row) => row.side === 'up')
    const down = table.rows.filter((row) => row.side === 'down')
    expect(up.length).toBeGreaterThan(100)
    expect(down.length).toBeGreaterThan(5)
    const statuses = new Set(table.rows.map((row) => row.status))
    expect([...statuses].map(String).sort((a, b) => a.localeCompare(b))).toEqual(['fake', 'none', 'pending', 'real'])
    const reasons = new Set(table.rows.filter((row) => row.status === 'pending').map((row) => row.reason))
    expect([...reasons].map(String).sort((a, b) => a.localeCompare(b))).toEqual(['not_fetched', 'suspended'])
    expect(up.some((row) => Number(row.drops) > 0)).toBe(true)
    expect(up.some((row) => row.lastEvent === 'reseal')).toBe(true)
    expect(up.some((row) => row.lastEvent === 'open')).toBe(true)
    expect(down.some((row) => row.lastEvent === 'open')).toBe(true)
    expect(down.some((row) => row.status === 'real')).toBe(true)
    expect(table.rows.some((row) => String(row.name).startsWith('*ST') && String(row.name).length > 12)).toBe(true)
    // 炸板的时刻是 13:45（模拟脚本）。
    const blown = up.find((row) => row.lastEvent === 'open' && Number(row.opens) === 1 && row.status === 'none')!
    expect(new Date(Number(blown.lastEventAt)).toISOString()).toBe('2026-12-07T05:45:00.000Z')
  })

  it('同一刻取两次逐项相等；盘中只算到现在', async () => {
    const a = await querySimCnSeals(at(`${MON}T10:35:00`), {})
    const b = await querySimCnSeals(at(`${MON}T10:35:00`), {})
    expect(a).toEqual(b)
    // 10:35 时还没到 13:45 的炸板。
    expect(
      a.rows.filter((row) => row.side === 'up').every((row) => row.status !== 'none' || row.lastEvent !== 'open'),
    ).toBe(true)
    expect(a.asOf).toBe(Date.parse(`${MON}T10:35:00+08:00`))
  })

  it('往日写 historical，说补不回来', async () => {
    const table = await querySimCnSeals(at(`${MON}T10:00:00`), { date: '2026-12-04' })
    expect(table.rows.every((row) => row.status === 'pending' && row.reason === 'historical')).toBe(true)
    expect(table.source.incomplete).toContain('cannot be filled in')
  })
})
