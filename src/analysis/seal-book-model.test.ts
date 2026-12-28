// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { blockReason, sealCounts, sealRowOf, sortSeals, trailPoints, type SealRowView } from './seal-book-model'

const row = (patch: Record<string, unknown>): SealRowView =>
  sealRowOf({ symbol: 'x', side: 'up', status: 'real', ...patch })!

describe('封板盘口件的纯计算', () => {
  it('认不出的行不要；坏的 JSON 当没有', () => {
    expect(sealRowOf({ symbol: 'x', side: 'up', status: 'weird' })).toBeNull()
    expect(row({ events: '{bad', trail: '[[1,"a"]]' })).toMatchObject({ events: [], trail: [] })
    expect(row({ events: '[[5,"drop",10,30]]' }).events).toEqual([{ time: 5, kind: 'drop', amount: 10, before: 30 }])
  })

  it('计数与整块原因：全是同一种整表原因才整块写；停牌不算', () => {
    const rows = [row({ status: 'real' }), row({ status: 'fake' }), row({ status: 'pending', reason: 'suspended' })]
    expect(sealCounts(rows)).toEqual({ real: 1, fake: 1, pending: 1, none: 0, total: 3 })
    expect(blockReason(rows)).toBeNull()
    expect(blockReason([row({ status: 'pending', reason: 'suspended' })])).toBeNull()
    expect(blockReason([row({ status: 'pending', reason: 'historical' })])).toBe('historical')
  })

  it('按封单排：真封在前、额从大到小，缺值在后；按量排看 qty', () => {
    const rows = [
      row({ symbol: 'a', amount: 10, qty: 300 }),
      row({ symbol: 'b', status: 'fake', amount: 99 }),
      row({ symbol: 'c', amount: 50, qty: 100 }),
      row({ symbol: 'd', amount: null }),
    ]
    expect(sortSeals(rows, 'seal', 'amount').map((item) => item.symbol)).toEqual(['c', 'a', 'd', 'b'])
    expect(sortSeals(rows, 'seal', 'qty').map((item) => item.symbol)).toEqual(['a', 'c', 'd', 'b'])
  })

  it('走势按这一行自己的最大值归一', () => {
    expect(
      trailPoints(
        [
          [0, 50],
          [1, 100],
        ],
        (time) => time * 10,
      ),
    ).toEqual([
      { m: 0, v: 0.5 },
      { m: 10, v: 1 },
    ])
  })
})
