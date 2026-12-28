// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据体检的覆盖与停更（#2859）。data-coverage.golden.json 是 tick-stock-panel（MIT，提交 636be1b，2026-12-23 重跑）tools.py 里
// _biz_days_behind、_coverage_section、_symbol_coverage、_check_data_coverage 跑出来的（packages/market/scripts/data_coverage_golden.py），
// 没有手改；data-coverage.cases.json 是 TSP 没有的几项，按 #2859 评论的口径手算。
import { describe, expect, it } from 'vite-plus/test'
import cases from './data-coverage.cases.json'
import {
  STALE_TRADING_DAYS,
  archiveCoverage,
  coverageOf,
  isDelistingName,
  lastSettledDay,
  scanFinancials,
  scanStale,
  sourceLag,
  tradingDaysBehind,
  type DayTest,
  type StaleInput,
} from './data-coverage'
import golden from './data-coverage.golden.json'

/** TSP 没有交易日历，按周一到周五近似（_biz_days_behind 的 weekday() < 5）。对它的金样例时换成这个。 */
const weekday: DayTest = (date) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day !== 0 && day !== 6
}

/** TSP _coverage_section 的形状。 */
const section = (dates: readonly string[]) => {
  const got = coverageOf(dates)
  return got
    ? { present: true, earliest_date: got.from, latest_date: got.to, trading_days: got.days }
    : { present: false }
}

describe('对 TSP 的金样例（周一到周五近似）', () => {
  it.each(golden.behind)('落后几个交易日：$name → $behind', ({ latest, today, behind }) => {
    expect(tradingDaysBehind(latest, today, weekday)).toBe(behind)
  })

  it.each(golden.section)('覆盖区间：$name', ({ dates, section: expected }) => {
    expect(section(dates)).toEqual(expected)
  })

  it.each(golden.symbol)('单标的停更：$name', ({ rows, marketLatest, latest, missing }) => {
    const own = rows.reduce((a, b) => (a > b ? a : b))
    // TSP 只看近 30 天的日 K（近 30 天一根都没有时 latest 是 null）；我们读的是仓库里真正的最后一根
    if (latest !== null) expect(own).toBe(latest)
    const scan =
      marketLatest === null
        ? null
        : scanStale(
            [
              { instrument: 'x', latest: own, lastHalted: false },
              { instrument: 'm', latest: marketLatest, lastHalted: false },
            ],
            weekday,
          )
    expect(scan?.rows.some((row) => row.instrument === 'x' && row.state === 'stale') ?? false).toBe(missing)
  })

  it.each(golden.check)('全市场与增强表：$name', ({ today, daily, enriched, minute, financials, result }) => {
    expect(section(daily)).toEqual(result.daily)
    expect(section(enriched)).toEqual(result.enriched)
    expect(section(minute)).toEqual(result.minute)
    const dailyLatest = coverageOf(daily)?.to ?? null
    const enrichedLatest = coverageOf(enriched)?.to ?? null
    // 「日线停留在 X, 落后最近工作日约 N 天」：N 就是 tradingDaysBehind
    const behind = tradingDaysBehind(dailyLatest, today, weekday)
    const dailyIssue = result.issues.find((issue) => issue.startsWith('日线停留在'))
    expect(dailyIssue ?? null).toBe(
      behind >= STALE_TRADING_DAYS
        ? `日线停留在 ${dailyLatest}, 落后最近工作日约 ${behind} 天(节假日可能高估), 建议补全。`
        : null,
    )
    // 「指标(enriched)停留在 X, 落后日线 Y」：增强表落后日 K 最新 ≥ 1 个交易日
    const enrichedStale =
      dailyLatest !== null && enrichedLatest !== null && tradingDaysBehind(enrichedLatest, dailyLatest, weekday) >= 1
    expect(result.issues.some((issue) => issue.startsWith('指标(enriched)停留在'))).toBe(enrichedStale)
    // 财务表最新报告期（latest_period）
    for (const [table, periods] of Object.entries(financials as Record<string, string[]>)) {
      const got = scanFinancials(
        periods.map((periodEnd) => ({ periodEnd, announceDate: null })),
        { today },
      )
      expect(got.latestPeriod).toBe(
        (result.financials as Record<string, { latest_period?: string }>)[table].latest_period,
      )
    }
  })

  it('按 A 股休市日历，国庆不算落后：TSP 的工作日近似说 7 天，其实是 2 个交易日', () => {
    const tsp = golden.behind.find((c) => c.name.startsWith('跨国庆'))!
    expect(tsp.behind).toBe(7)
    expect(tradingDaysBehind(tsp.latest, tsp.today)).toBe(2)
  })
})

describe('#2859 写定的口径（手算样例）', () => {
  it('单标的停更：退市整理、停牌中、来源也停在这天单列，其余是停更', () => {
    expect(scanStale(cases.stale.series as StaleInput[])).toEqual(cases.stale.result)
  })

  it('退市整理期按简称的「退」认，*ST 不算', () => {
    expect(isDelistingName('*ST模拟退')).toBe(true)
    expect(isDelistingName('退市模拟')).toBe(true)
    expect(isDelistingName('*ST模拟')).toBe(false)
    expect(isDelistingName(null)).toBe(false)
  })

  it.each(cases.lag)('单标的滞后：$name', ({ local, source, settled, result }) => {
    expect(sourceLag(local, source, settled)).toEqual(result)
  })

  it.each(cases.financials)('财务缺期：$name', ({ rows, today, listedOn, result, ...rest }) => {
    const delistedOn = 'delistedOn' in rest ? (rest.delistedOn as string) : null
    expect(scanFinancials(rows, { today, listedOn, delistedOn })).toEqual(result)
  })

  it.each(cases.archive)('每日存档的覆盖：$name', ({ days, reference, keepFrom, result }) => {
    expect(archiveCoverage(days, { reference, keepFrom })).toEqual(result)
  })

  it.each(cases.settled)('最近一个已定的交易日：$name', ({ now, cutoff, day }) => {
    expect(lastSettledDay(Date.parse(now), cutoff)).toBe(day)
  })
})
