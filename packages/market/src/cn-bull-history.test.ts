// SPDX-License-Identifier: AGPL-3.0-only
// 近一年牛股（#2724）对金样例：cn-bull-history.vectors.json 由 scripts/vectors/cn_bull_history.py 按票里的口径独立算出（不引 TS 代码），
// 覆盖除权日、缺一天（整天没存档与个股停牌）、ST 当日改名、北交所、新股前 5 日（存档里认的与品种主表给的）、窗口恰在存档头尾、回放、并列、涨停原因。
import { describe, expect, it } from 'vite-plus/test'
import { cnBullArchive, cnBullHistory, cnBullRank, cnBullReason, type CnBullDay } from './cn-bull-history'
import vectors from './cn-bull-history.vectors.json'

type Vector = {
  name: string
  calendar: string[]
  days: CnBullDay[]
  options: Parameters<typeof cnBullHistory>[2]
  expected: unknown
}

describe('近一年牛股（金样例）', () => {
  it.each(vectors as unknown as Vector[])('$name', ({ calendar, days, options, expected }) => {
    expect(cnBullHistory(calendar, days, options)).toEqual(expected)
  })

  it('金样例覆盖了票里列的每种情形（夹具被改空时这里红）', () => {
    const all = vectors as unknown as Vector[]
    expect(all.length).toBeGreaterThanOrEqual(12)
    const rows = all.flatMap(
      (vector) => (vector.expected as { rows: { reasonState: string; gapDate: unknown }[] }).rows,
    )
    expect(new Set(rows.map((row) => row.reasonState))).toEqual(new Set(['found', 'none', 'early', 'missing']))
    expect(rows.some((row) => row.gapDate !== null)).toBe(true)
  })

  it('存档是空的、回放日早于存档：没有行，archiveFrom 是 null', () => {
    const calendar = ['2026-03-02', '2026-03-03']
    expect(cnBullRank(cnBullArchive(calendar, []), { end: '2026-03-03', window: 1 })).toEqual({
      archiveFrom: null,
      archiveDays: 0,
      endDate: null,
      rows: [],
    })
    const day: CnBullDay = { date: '2026-03-03', rows: [['600001.XSHG', 'A', 10, 11, 10, 11, 10]] }
    expect(cnBullRank(cnBullArchive(calendar, [day]), { end: '2026-03-02', window: 1 }).rows).toEqual([])
  })

  it('涨停原因：没有涨停原因存档时（from 是 null）一律是早于存档', () => {
    expect(cnBullReason('600001.XSHG', ['2026-03-02'], { from: null, days: {} })).toEqual({
      reason: null,
      reasonState: 'early',
    })
  })
})
