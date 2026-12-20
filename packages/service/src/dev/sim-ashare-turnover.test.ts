// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { hasNativeEngine } from '@katanaview/data-engine'
import { querySimCnIntraday } from '@katanaview/market/sim'
import { querySimCnTurnover } from './sim-ashare-turnover.ts'

// 2026-09-30 是周三、交易日；北京时间 = UTC + 8。
const at = (iso: string) => ({ now: () => Date.parse(iso) })

describe.skipIf(!hasNativeEngine())('模拟两市预测成交', () => {
  it('盘中只到此刻那一分钟；累计跟模拟分时的上证加深证综指对得上；节奏用 5 个往日，预测落在实际全天附近', async () => {
    const clock = at('2026-09-30T02:30:00Z') // 10:30
    const table = await querySimCnTurnover(clock, 'cn.turnoverProjection', {})
    const last = table.rows.at(-1)!
    expect(last).toMatchObject({ clock: '10:30', status: 'ok', profileDays: 5 })
    const intraday = await querySimCnIntraday(clock, 'cn.intraday', {})
    const cumAt = (symbol: string) =>
      intraday.rows.find((row) => row.symbol === symbol && row.clock === '10:30')!.cumAmount as number
    expect(last.cumAmount).toBeCloseTo(cumAt('000001.XSHG') + cumAt('399106.XSHE'), -2)
    const full = (await querySimCnTurnover(at('2026-09-30T12:00:00Z'), 'cn.turnoverProjection', {})).rows.at(-1)!
    expect(Math.abs((last.projected as number) / (full.cumAmount as number) - 1)).toBeLessThan(0.25)
    expect(table.rows[0]).toMatchObject({ clock: '09:30', status: 'too_early', projected: null })
  })

  it('开盘前不写日子给上一个交易日的全天；写了今天报还没出；参数不对报错', async () => {
    const early = at('2026-09-30T01:00:00Z')
    expect((await querySimCnTurnover(early, 'cn.turnoverProjection', {})).rows.at(-1)).toMatchObject({
      clock: '15:00',
      time: Date.parse('2026-09-29T07:00:00Z'),
    })
    await expect(querySimCnTurnover(early, 'cn.turnoverProjection', { date: '2026-09-30' })).rejects.toThrow('还没出')
    await expect(querySimCnTurnover(at('2026-09-30T02:30:00Z'), 'cn.turnoverProjection', { x: 1 })).rejects.toThrow(
      '参数不对',
    )
  })
})
