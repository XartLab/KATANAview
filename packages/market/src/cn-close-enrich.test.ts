// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { adjustToLatest, ENRICH_COLUMNS, enrichLast, enrichSeries, type EnrichBar } from './cn-close-enrich'
import golden from './cn-close-enrich.golden.json'

type Case = {
  name: string
  bars: [string, number, number, number, number, number][]
  expect: Record<string, unknown[]>
}

const cases = golden.cases as unknown as Case[]

const barsOf = (rows: Case['bars']): EnrichBar[] =>
  rows.map(([, open, high, low, close, volume]) => ({ open, high, low, close, volume }))

/** 浮点的相对误差：polars 的滚动均值、标准差是增量算的，跟逐窗口求和的末几位可能不同。 */
function close(actual: number | null, expected: unknown): boolean {
  if (expected === null) return actual === null
  if (actual === null) return false
  const want = expected as number
  return Math.abs(actual - want) <= 1e-9 * Math.max(1, Math.abs(want))
}

describe('盘后增强表（金样例：TSP 2fcd397 compute_indicators 原函数跑出）', () => {
  it('列跟 TSP 的指标列一一对上', () => {
    expect([...ENRICH_COLUMNS]).toEqual(golden.columns)
  })

  it.each(cases)('$name：每一列每一天都对上', ({ bars, expect: want }) => {
    const series = enrichSeries(barsOf(bars))
    const misses: string[] = []
    for (const column of ENRICH_COLUMNS) {
      const values = series[column]
      expect(values).toHaveLength(bars.length)
      values.forEach((value, i) => {
        if (!close(value, want[column]![i])) misses.push(`${column}[${i}] = ${value}，应为 ${String(want[column]![i])}`)
      })
    }
    expect(misses.slice(0, 10)).toEqual([])
  })

  it('最后一天的一行就是整段的最后一位；没有日线是 null', () => {
    const bars = barsOf(cases[0]!.bars)
    const series = enrichSeries(bars)
    const row = enrichLast(bars)!
    for (const column of ENRICH_COLUMNS) expect(row[column]).toBe(series[column][bars.length - 1])
    expect(enrichLast([])).toBeNull()
  })
})

describe('换到最新一天的价格口径（交易所昨收逐日换算）', () => {
  const bar = (close: number, prevClose: number | null, gapBefore = false) => ({
    open: close,
    high: close,
    low: close,
    close,
    volume: 100,
    prevClose,
    ...(gapBefore ? { gapBefore } : {}),
  })

  it('除权日（昨收参考价 5、前一天收 10）之前的价格乘 0.5，量不动', () => {
    const out = adjustToLatest([bar(10, 9.8), bar(10, 10), bar(5.5, 5), bar(5.6, 5.5)])
    expect(out.map((b) => b.close)).toEqual([5, 5, 5.5, 5.6])
    expect(out.every((b) => b.volume === 100)).toBe(true)
  })

  it('没有除权时价格不变', () => {
    const out = adjustToLatest([bar(10, 9.8), bar(10.5, 10), bar(10.2, 10.5)])
    expect(out.map((b) => b.close)).toEqual([10, 10.5, 10.2])
  })

  it('中间缺日或昨收缺失就截断，只留之后的一段', () => {
    expect(adjustToLatest([bar(10, 9.8), bar(10, 10), bar(11, 11, true), bar(11.2, 11)])).toHaveLength(2)
    expect(adjustToLatest([bar(10, 9.8), bar(10, null), bar(10.1, 10)])).toHaveLength(2)
  })

  it('目标日的 prev_close 就是交易所昨收（换算到当天口径以后）', () => {
    const row = enrichLast(adjustToLatest([bar(10, 9.8), bar(10, 10), bar(5.5, 5)]))!
    expect(row.prev_close).toBe(5)
    expect(row.change_pct).toBeCloseTo(0.1, 12)
  })
})
