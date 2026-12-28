// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  alertOf,
  applyRanges,
  basicCell,
  BASIC_FIELDS,
  changePercent,
  chunk,
  columnValue,
  filterScan,
  formatCnAmount,
  groupFailures,
  parseRanges,
  parseScanConditions,
  passes,
  readAsOf,
  sharesOf,
  type ShareData,
  type ScanCondition,
  type ScanHit,
} from './scan-model'

const last = {
  open: 10,
  high: 11,
  low: 9,
  close: 10.5,
  volume: 1000,
  prevClose: 10 as number | null,
  amount: 2.5e8 as number | null,
}
const row = (values: (number | null)[], previous: (number | null)[], over: Partial<ScanHit> = {}): ScanHit => ({
  symbol: 'X',
  name: null,
  time: 0,
  values,
  previous,
  last,
  ...over,
})

describe('脚本扫描的条件', () => {
  it('高于、低于比这一根；上穿、下穿要前一根在另一边', () => {
    const value = (op: ScanCondition['op'], target: number): ScanCondition => ({
      output: 0,
      op,
      target: { kind: 'value', value: target },
    })
    expect(passes(row([11], [9]), value('above', 10))).toBe(true)
    expect(passes(row([11], [9]), value('below', 10))).toBe(false)
    expect(passes(row([11], [9]), value('crossUp', 10))).toBe(true)
    expect(passes(row([11], [10.5]), value('crossUp', 10))).toBe(false)
    expect(passes(row([9], [10]), value('crossDown', 10))).toBe(true)
    expect(passes(row([null], [10]), value('above', 1))).toBe(false)
  })

  it('比另一个输出：快线上穿慢线（两条线前一根、这一根都看）', () => {
    const cross: ScanCondition = { output: 0, op: 'crossUp', target: { kind: 'output', index: 1 } }
    expect(passes(row([12, 11], [10, 10.5]), cross)).toBe(true)
    expect(passes(row([12, 11], [11, 10.5]), cross)).toBe(false)
    expect(passes(row([12, null], [10, 10.5]), cross)).toBe(false)
  })

  it('全部条件都满足才留；取不到数据的行另交', () => {
    const { hits, failed } = filterScan(
      [row([5], [4]), row([15], [14]), { symbol: 'Y', name: null, error: 'no_bars' }],
      [{ output: 0, op: 'above', target: { kind: 'value', value: 10 } }],
    )
    expect(hits.map((hit) => hit.values[0])).toEqual([15])
    expect(failed).toEqual([{ symbol: 'Y', name: null, error: 'no_bars' }])
  })

  it('设置里的 JSON：坏的项丢掉', () => {
    const text = JSON.stringify([
      { output: 0, op: 'above', target: { kind: 'value', value: 1 } },
      { output: -1, op: 'above', target: { kind: 'value', value: 1 } },
      { output: 0, op: 'nope', target: { kind: 'value', value: 1 } },
      { output: 1, op: 'crossUp', target: { kind: 'output', index: 0 } },
    ])
    expect(parseScanConditions(text)).toHaveLength(2)
    expect(parseScanConditions('{')).toEqual([])
  })

  it('比数值的条件能挂成价位告警，比输出的不能', () => {
    expect(alertOf({ output: 0, op: 'crossUp', target: { kind: 'value', value: 3 } })).toEqual({
      condition: 'above',
      price: 3,
    })
    expect(alertOf({ output: 0, op: 'crossUp', target: { kind: 'output', index: 1 } })).toBeNull()
  })
})

describe('A 股扫描的读数与范围', () => {
  it('涨跌幅按前收算，前收不知道是 null；成交额写成万 / 亿', () => {
    expect(changePercent({ close: 11, prevClose: 10 })).toBeCloseTo(10)
    expect(changePercent({ close: 11, prevClose: null })).toBeNull()
    expect(changePercent({ close: 11, prevClose: 0 })).toBeNull()
    expect(formatCnAmount(2.5e8)).toBe('2.50亿')
    expect(formatCnAmount(12_345_678)).toBe('1234.57万')
    expect(formatCnAmount(900)).toBe('900')
    expect(formatCnAmount(null)).toBe('—')
  })

  it('数值范围：两端含；缺值的行设了范围就不留；成交额按亿', () => {
    const rows = [
      row([1], [0], { symbol: 'A', last: { ...last, close: 5, amount: 1e8 } }),
      row([2], [0], { symbol: 'B', last: { ...last, close: 15, amount: null } }),
      row([null], [0], { symbol: 'C', last: { ...last, close: 25, amount: 5e8 } }),
    ]
    const ids = (ranges: Parameters<typeof applyRanges>[1]) => applyRanges(rows, ranges).map((hit) => hit.symbol)
    expect(ids([{ column: 'close', min: 5, max: 15 }])).toEqual(['A', 'B'])
    expect(ids([{ column: 'amount', min: 1, max: null }])).toEqual(['A', 'C'])
    expect(ids([{ column: 'out0', min: 0, max: null }])).toEqual(['A', 'B'])
    expect(ids([{ column: 'close', min: null, max: null }])).toEqual(['A', 'B', 'C'])
    expect(columnValue(rows[0], 'amount')).toBe(1)
  })

  it('范围从设置里读：坏的与重复的列丢掉', () => {
    const text = JSON.stringify([
      { column: 'close', min: 1, max: 'x' },
      { column: 'close', min: 2, max: 3 },
      { column: 'bogus', min: 1, max: 2 },
      { column: 'out2', min: null, max: 4 },
    ])
    expect(parseRanges(text)).toEqual([
      { column: 'close', min: 1, max: null },
      { column: 'out2', min: null, max: 4 },
    ])
    expect(parseRanges('{')).toEqual([])
  })

  it('历史日期：空是最新，格式或日历不对是不行（不悄悄当最新去扫）', () => {
    expect(readAsOf('')).toEqual({ ok: true, asOf: null })
    expect(readAsOf('2026-11-20')).toEqual({ ok: true, asOf: '2026-11-20' })
    expect(readAsOf('2026-02-30')).toEqual({ ok: false })
    expect(readAsOf('2026-13-01')).toEqual({ ok: false })
    expect(readAsOf('2026-00-10')).toEqual({ ok: false })
    expect(readAsOf('20261120')).toEqual({ ok: false })
  })

  it('分批与失败分组', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunk([], 2)).toEqual([])
    const groups = groupFailures([
      { symbol: 'A', name: '甲', error: 'no_bar_on_date' },
      { symbol: 'B', name: null, error: 'no_bar_on_date' },
      { symbol: 'C', name: null, error: 'no_bars' },
    ])
    expect(groups.map((group) => [group.code, group.items])).toEqual([
      ['no_bar_on_date', ['A 甲', 'B']],
      ['no_bars', ['C']],
    ])
  })
})

describe('基础过滤的字段（#2846）', () => {
  const day = Date.parse('2026-12-14T00:00:00Z')
  const basics = { momentum5: 0.052, momentum20: -0.1, volumeRatio5: 1.8, rsi14: 28.5, limitStreak: 2 }
  const ready: ShareData = {
    status: 'ready',
    day: '2026-12-14',
    byRef: sharesOf([
      { symbol: 'A', last: 20, marketCap: 2e10, floatMarketCap: 1e10, turnoverRate: 3.2 },
      { symbol: 'B', last: 0, marketCap: 2e10, floatMarketCap: null, turnoverRate: null },
    ]),
  }
  const hit = (symbol: string, over: Partial<ScanHit> = {}) =>
    row([], [], { symbol, time: day, last: { ...last, close: 21 }, basics, ...over })

  it('涨幅换成百分数；市值 = 这根收盘 × 由快照推的股本（亿）；换手率取快照的', () => {
    const a = hit('A')
    expect(basicCell(a, 'momentum5', ready)).toEqual({ value: expect.closeTo(5.2, 12) })
    expect(basicCell(a, 'momentum20', ready).value).toBeCloseTo(-10, 12)
    expect(basicCell(a, 'limitStreak', ready)).toEqual({ value: 2 })
    // 股本 1e9 股，收盘 21 → 210 亿；流通 5e8 股 → 105 亿。
    expect(basicCell(a, 'marketCap', ready).value).toBeCloseTo(210, 9)
    expect(basicCell(a, 'floatCap', ready).value).toBeCloseTo(105, 9)
    expect(basicCell(a, 'turnover', ready)).toEqual({ value: 3.2 })
  })

  it('缺数据写原因，不当 0', () => {
    expect(basicCell(hit('A', { basics: undefined }), 'rsi14', ready)).toEqual({ value: null, why: 'notDaily' })
    expect(basicCell(hit('A', { basics: { ...basics, rsi14: null } }), 'rsi14', ready).why).toBe('short')
    expect(basicCell(hit('A', { basics: { ...basics, limitStreak: null } }), 'limitStreak', ready).why).toBe(
      'notAshare',
    )
    expect(basicCell(hit('A'), 'marketCap', { status: 'pending' }).why).toBe('snapshotPending')
    expect(basicCell(hit('A'), 'marketCap', { status: 'missing', reason: 'x' }).why).toBe('snapshotMissing')
    expect(basicCell(hit('Z'), 'marketCap', ready).why).toBe('notInSnapshot')
    // 快照最新价是 0：推不出股本。
    expect(basicCell(hit('B'), 'marketCap', ready).why).toBe('notInSnapshot')
    // 看的是前一个交易日：快照的换手率不是那天的。
    expect(basicCell(hit('A', { time: day - 86_400_000 }), 'turnover', ready).why).toBe('otherDay')
  })

  it('范围按新字段过滤（量比 > 1.5 且 RSI14 < 30），缺值的行不留；存档认得新字段', () => {
    const rows = [
      hit('A'),
      hit('B', { basics: { ...basics, volumeRatio5: 1.2 } }),
      hit('C', { basics: { ...basics, rsi14: null } }),
    ]
    const ids = applyRanges(
      rows,
      [
        { column: 'volumeRatio', min: 1.5, max: null },
        { column: 'rsi14', min: null, max: 30 },
      ],
      ready,
    ).map((item) => item.symbol)
    expect(ids).toEqual(['A'])
    const text = JSON.stringify(BASIC_FIELDS.map((column) => ({ column, min: 1, max: null })))
    expect(parseRanges(text).map((range) => range.column)).toEqual([...BASIC_FIELDS])
  })
})
