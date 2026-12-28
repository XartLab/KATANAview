// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnSignals, simSpeedRing } from './cn-signals'
import { CN_SIGNALS } from '../cn-intraday-signals'

const at = (iso: string) => ({ now: () => Date.parse(iso) })

describe('模拟的盘中异动与涨速', () => {
  it('盘中：每只模拟 A 股一行涨速，样本满 5 分钟有数；同一刻取两次一样', async () => {
    const clock = at('2026-12-04T03:00:00Z') // 北京时间 11:00
    const table = await querySimCnSignals(clock, 'cn.speed', {})
    expect(table.rows).toHaveLength(6)
    for (const row of table.rows) {
      expect(row.sampleMinutes).toBe(5)
      expect(typeof row.speed).toBe('number')
    }
    expect(await querySimCnSignals(clock, 'cn.speed', {})).toEqual(table)
  })

  it('开盘头几分钟、午后开盘头几分钟写样本分钟，不硬算', async () => {
    for (const [iso, minutes] of [
      ['2026-12-04T01:32:00Z', 2],
      ['2026-12-04T05:03:00Z', 3],
    ] as const) {
      const table = await querySimCnSignals(at(iso), 'cn.speed', {})
      for (const row of table.rows) {
        expect(row.speed).toBeNull()
        expect(row.sampleMinutes).toBe(minutes)
      }
    }
  })

  it('收市后、周末取最近一次收市的那一段（15:00 往前）', () => {
    const ring = simSpeedRing(Date.parse('2026-12-06T04:00:00Z')) // 周日
    expect(new Date(ring.at(-1)!.at).toISOString()).toBe('2026-12-04T07:00:00.000Z')
    expect(simSpeedRing(Date.parse('2026-12-04T04:30:00Z')).at(-1)!.at).toBe(Date.parse('2026-12-04T11:30:00+08:00'))
    expect(ring.length).toBe(11)
  })

  it('交易日开盘前不拿上一段顶替：说还没开盘', async () => {
    await expect(querySimCnSignals(at('2026-12-07T01:10:00Z'), 'cn.speed', {})).rejects.toThrow('还没开盘')
  })

  it('信号聚合：只出命中的票，信号编号认得、按优先级排', async () => {
    const table = await querySimCnSignals(at('2026-12-04T03:00:00Z'), 'cn.intradaySignals', {})
    let last = -1
    for (const row of table.rows) {
      const signals = String(row.signals).split(',')
      for (const signal of signals) expect(CN_SIGNALS).toContain(signal)
      expect(row.top).toBe(signals[0])
      expect(row.priority as number).toBeGreaterThanOrEqual(last)
      last = row.priority as number
    }
  })
})
