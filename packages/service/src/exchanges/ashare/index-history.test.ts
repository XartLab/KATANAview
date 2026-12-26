// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createIndexHistory } from './index-history.ts'

const DAY = 86_400_000
const start = Date.parse('2026-12-22T00:00:00Z')

describe('三大指数往日的涨跌幅', () => {
  it('从日 K 算成百分数；几十天共用一次取数；没有前一天的、没有那天的是 null', async () => {
    let asked = 0
    const history = createIndexHistory({
      now: () => start,
      bars: async () => {
        asked++
        return [100, 102, 51].map((close, index) => ({ time: start + index * DAY, close }))
      },
    })
    const rows = await history.changes('2026-12-23')
    expect(rows).toHaveLength(3)
    expect(rows![0]!.changePercent).toBeCloseTo(2)
    expect((await history.changes('2026-12-24'))![0]!.changePercent).toBeCloseTo(-50)
    expect(await history.changes('2026-12-22')).toBeNull()
    expect(asked).toBe(3)
  })

  it('没取到的不留着，下一次再取', async () => {
    let fail = true
    const history = createIndexHistory({
      now: () => start,
      bars: async () => {
        if (fail) throw new Error('x')
        return [100, 110].map((close, index) => ({ time: start + index * DAY, close }))
      },
    })
    await expect(history.changes('2026-12-23')).rejects.toThrow('x')
    fail = false
    expect(await history.changes('2026-12-23')).toHaveLength(3)
  })
})
