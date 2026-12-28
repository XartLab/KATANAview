// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay } from '@katanaview/market/rules'
import { describe, expect, it } from 'vite-plus/test'
import { createAbnormalEdge } from './abnormal-edge.ts'
import { buildMatrix } from './day-bars-calc.ts'
import type { DayFile } from './day-bars.ts'

const calendar = ['2026-12-25']
while (calendar.length < 40) calendar.unshift(previousTradingDay(calendar[0]!, 'cn'))

// 两天各涨 10%：第二天 3 日偏离 +21%。
const files = calendar.map((date, at): DayFile => {
  const close = at === 39 ? 12.1 : at === 38 ? 11 : 10
  const prev = at === 39 ? 11 : 10
  return { date, rows: [['600000.XSHG', '浦发银行', close, close, close, close, prev, 100, 1000]] } as DayFile
})
const matrix = buildMatrix(calendar, files)

describe('异动边缘的本机服务', () => {
  it('个股读存档矩阵，上游只取基准指数；取不到的下次再取，全取不到写原因', async () => {
    const asked: string[] = []
    let down = true
    const service = createAbnormalEdge({
      matrixAt: async () => ({ matrix, end: 39 }),
      indexChanges: async (ref) => {
        asked.push(ref)
        if (down) throw new Error('上游挂了')
        return new Map(calendar.map((date) => [date, 0]))
      },
      now: () => 0,
    })
    await expect(service.query(undefined)).rejects.toMatchObject({ code: 'source_error' })
    expect(asked).toHaveLength(7)
    down = false
    const table = await service.query(undefined)
    expect(table.rows[0]).toMatchObject({ symbol: '600000.XSHG', status: 'triggered', deviate3: 0.21 })
    await service.query(undefined)
    expect(asked).toHaveLength(14)
  })
})
