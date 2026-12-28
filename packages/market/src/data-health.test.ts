// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据体检的判据对 TSP 的金样例（#2787）。data-health.golden.json 是用 tick-stock-panel（MIT，提交 ef7a9c9）的
// daily_validation.py、minute_gaps.py、data_integrity.py 里的函数跑出来的，生成方式写在 JSON 的 $comment 里，没有手改。
import { describe, expect, it } from 'vite-plus/test'
import {
  dailyRowChecks,
  estimateMissingBars,
  expectedMinuteBars,
  haltShape,
  healthProfile,
  isIntradaySnapshot,
  scanMinuteGaps,
  type DailyCheck,
  type DailyRowInput,
} from './data-health'
import golden from './data-health.golden.json'

/** TSP 判据的中文原文 → 我们的判据 id。 */
const LABELS: Record<string, DailyCheck> = {
  股票代码缺失: 'symbol-missing',
  日期缺失或非法: 'date-invalid',
  '成交量缺失、非有限或为负': 'volume-invalid',
  开盘价缺失或非有限: 'open-invalid',
  最高价缺失或非有限: 'high-invalid',
  最低价缺失或非有限: 'low-invalid',
  收盘价缺失或非有限: 'close-invalid',
  非停牌日开高低收存在零价或负价: 'non-positive-price',
  '最高价小于开盘价、收盘价或最低价': 'high-below',
  '最低价大于开盘价、收盘价或最高价': 'low-above',
  日期与文件分区不符: 'date-mismatch',
  成交额非有限或为负: 'amount-invalid',
}

const num = (value: unknown): number | null =>
  value === null || value === undefined
    ? null
    : value === 'NaN'
      ? Number.NaN
      : value === 'Infinity'
        ? Infinity
        : value === '-Infinity'
          ? -Infinity
          : (value as number)

function rowOf(raw: Record<string, unknown>): DailyRowInput {
  return {
    symbol: (raw.symbol as string | null) ?? null,
    date: (raw.date as string | null) ?? null,
    open: num(raw.open),
    high: num(raw.high),
    low: num(raw.low),
    close: num(raw.close),
    volume: num(raw.volume),
    ...('amount' in raw ? { amount: num(raw.amount) } : {}),
  }
}

describe('日 K 行判据（对 TSP _daily_validation / invalid_daily_rows）', () => {
  it.each(golden.daily)('$name', ({ row, day, invalid, hits }) => {
    const got = dailyRowChecks(rowOf(row), day === null ? {} : { day })
    expect(got).toEqual(hits.map((hit) => ({ check: LABELS[hit.label], undetermined: hit.value === null })))
    expect(got.length > 0).toBe(invalid)
  })

  it('TSP 判为没问题、却有零价或负价的行，都是停牌零价', () => {
    for (const { row, invalid } of golden.daily) {
      const input = rowOf(row)
      const zero = [input.open, input.high, input.low, input.close].some((p) => p !== null && p <= 0)
      if (!invalid && zero) expect(haltShape(input)).toBe('zero-price')
    }
  })

  it('零量平价（停牌日给昨收）认作停牌；有量的、坏行都不是停牌', () => {
    const base = { symbol: '600000', date: '2026-10-09', amount: undefined }
    expect(haltShape({ ...base, open: 10, high: 10, low: 10, close: 10, volume: 0 })).toBe('flat-no-volume')
    expect(haltShape({ ...base, open: 10, high: 10, low: 10, close: 10, volume: 5 })).toBeNull()
    expect(haltShape({ ...base, open: 10, high: 9, low: 10, close: 10, volume: 0 })).toBeNull()
  })

  it('A 股交易日历：国庆休市日的日 K 命中 non-trading-day，工作日近似会漏掉它', () => {
    const row = { symbol: '600000', open: 10, high: 10.5, low: 9.8, close: 10.2, volume: 100 }
    // 2026-10-05 是周一，但在国庆休市里（rules-cn.ts 的 2026 休市日）
    expect(dailyRowChecks({ ...row, date: '2026-10-05' }, { calendar: 'cn' })).toEqual([
      { check: 'non-trading-day', undetermined: false },
    ])
    expect(dailyRowChecks({ ...row, date: '2026-10-09' }, { calendar: 'cn' })).toEqual([])
  })
})

describe('分钟（对 TSP minute_gaps）', () => {
  it.each(golden.expectedBars)('应有根数：$name → $expected', ({ tradeDate, today, now, expected }) => {
    expect(expectedMinuteBars(tradeDate, today, { hour: now[0], minute: now[1] })).toBe(expected)
  })

  it.each(golden.estimateMissing)('估计缺几根：$name → $missing', ({ minutes, tradeDate, now, missing }) => {
    const [date, clock] = now.split('T')
    expect(
      estimateMissingBars(minutes, tradeDate, {
        date,
        hour: Number(clock.slice(0, 2)),
        minute: Number(clock.slice(3, 5)),
      }),
    ).toBe(missing)
  })

  it.each(golden.scan)('缺口扫描：$name', ({ days, today, now, limit, result }) => {
    const got = scanMinuteGaps(days, { today, now: { hour: now[0], minute: now[1] }, limit })
    expect(
      got.gaps.map((gap) => ({
        symbol: gap.instrument,
        date: gap.date,
        actual_bars: gap.actual,
        expected_bars: gap.expected,
        missing_bars: gap.missing,
        first_time: gap.first,
        last_time: gap.last,
      })),
    ).toEqual(result.gaps)
    expect(got.halted.length).toBe(result.inactive_symbol_days)
    expect(got.truncated).toBe(result.truncated)
    // TSP 截断时停在第 limit 条，不再往后扫；我们扫完（total 写全），所以截断那条不比扫了几天
    if (!result.truncated) expect(got.scannedDays).toBe(result.scanned_dates)
  })

  it('截断照实写：返回 limit 条，total 是全部；恰好 limit 条不算截断（TSP 会标截断）', () => {
    const day = (instrument: string, minutes: number) => ({
      instrument,
      date: '2026-10-08',
      minutes,
      first: '09:30',
      last: '10:00',
      zeroActivity: false,
      dailyActive: true,
    })
    const options = { today: '2026-10-09', now: { hour: 15, minute: 30 }, limit: 2 }
    const three = scanMinuteGaps([day('a', 1), day('b', 2), day('c', 3)], options)
    expect([three.gaps.length, three.total, three.truncated]).toEqual([2, 3, true])
    const two = scanMinuteGaps([day('a', 1), day('b', 2)], options)
    expect([two.gaps.length, two.total, two.truncated]).toEqual([2, 2, false])
  })
})

describe('盘中快照（对 TSP _is_snapshot）', () => {
  it.each(golden.snapshot)('$name → $snapshot', ({ day, fetchedAt, snapshot }) => {
    expect(isIntradaySnapshot(day, fetchedAt)).toBe(snapshot)
  })
})

describe('画像', () => {
  it('覆盖按并集数 A 股交易日（国庆不算），各类问题照数', () => {
    const profile = healthProfile(
      [
        { from: '2026-09-28', to: '2026-10-09' },
        { from: '2026-10-08', to: '2026-10-12' },
      ],
      { 'bad-row': 2, snapshot: 1, 'minute-gap': 3, halted: 4 },
    )
    // 9-28、9-29、9-30、10-08、10-09、10-12 是交易日（10-01–10-07 国庆休市，10-10、10-11 周末；rules-cn.ts）
    expect(profile).toEqual({
      coverage: { from: '2026-09-28', to: '2026-10-12' },
      tradingDays: 6,
      badRows: 2,
      snapshotRows: 1,
      haltedDays: 4,
      minuteGaps: 3,
    })
    expect(healthProfile([], { 'bad-row': 0, snapshot: 0, 'minute-gap': 0, halted: 0 }).coverage).toBeNull()
  })
})
