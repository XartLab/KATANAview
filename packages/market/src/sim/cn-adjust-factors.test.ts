// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnAdjustFactors } from './cn-adjust-factors'
import { SIM_FUND_SPLIT_DATE, simFactors } from './sim-market'

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const clock = (at: number) => ({ now: () => at, every: () => () => {} })

describe('模拟的复权因子数据集（#2693）', () => {
  it('跟模拟行情复权用同一组因子；模拟时钟之前还没生效的不给（PIT）', async () => {
    const after = await querySimCnAdjustFactors(clock(day('2026-10-08')), { symbol: '589990.XSHG' })
    expect(after.rows).toEqual(simFactors('589990.XSHG').map(({ time, factor }) => ({ date: time, factor })))
    expect(after.rows[0].date).toBe(day(SIM_FUND_SPLIT_DATE))
    const before = await querySimCnAdjustFactors(clock(day('2026-08-01')), { symbol: '589990.XSHG' })
    expect(before.rows).toEqual([])
    await expect(querySimCnAdjustFactors(clock(0), {})).rejects.toMatchObject({ code: 'invalid_request' })
  })
})
