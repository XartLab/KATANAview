// SPDX-License-Identifier: AGPL-3.0-only
// 财务报表算法的金样例（#2756）：cn-financials.vectors.json 由 packages/market/scripts/cn_financials_reference.py（照 TSP 口径另写的 Python 参考实现）
// 读 cn-financials-scenario.json 跑出；这里把同一份报告当数据集的行喂给 TS 实现，逐位对上（toEqual，不放容差）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_financials_reference.py`，再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow } from './wire/dataset'
import {
  asOf,
  beijingDate,
  coreMetrics,
  lastYearPeriodEnd,
  reportsOf,
  singleQuarter,
  yoy,
  yoyOf,
  type FinancialReport,
} from './cn-financials'
import vectors from './cn-financials.vectors.json'

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`)
const fields = Object.keys(vectors.reports[0].values)
const pick = (values: Readonly<Record<string, number | null>>) =>
  Object.fromEntries(fields.map((name) => [name, values[name] ?? null]))

/** 场景里的报告 → 数据集的行（日期是那天 UTC 0 点的毫秒，同按配置接的源的 date 写法）。 */
const rows: DatasetRow[] = vectors.reports.map((report) => ({
  symbol: vectors.symbol,
  periodEnd: utc(report.periodEnd),
  announceDate: utc(report.announceDate),
  revised: report.revised,
  ...report.values,
}))
const { reports, dropped } = reportsOf(rows)

describe('财务报表的金样例（Python 参考实现跑出）', () => {
  it('每一行都认得出', () => {
    expect(dropped).toBe(0)
    expect(reports).toHaveLength(vectors.reports.length)
  })

  it.each(vectors.cases)('交易日 $date：看得到的版本、单季、同比、核心指标都和参考实现一致', (expected) => {
    const visible = asOf(reports, expected.date)
    expect(visible.map(({ periodEnd, announceDate, revised }) => ({ periodEnd, announceDate, revised }))).toEqual(
      expected.visible,
    )
    const quarter = singleQuarter(visible)
    const quarterByEnd: Record<string, unknown> = {}
    const yoyByEnd: Record<string, unknown> = {}
    const metricsByEnd: Record<string, unknown> = {}
    visible.forEach((report, index) => {
      const single = quarter[index]
      quarterByEnd[report.periodEnd] = { values: pick(single.values), missingPrevious: single.missingPrevious ?? false }
      yoyByEnd[report.periodEnd] = {
        cumulative: {
          revenue: yoyOf(visible, report, 'revenue'),
          netIncomeParent: yoyOf(visible, report, 'netIncomeParent'),
        },
        quarter: {
          revenue: yoyOf(quarter, single, 'revenue'),
          netIncomeParent: yoyOf(quarter, single, 'netIncomeParent'),
        },
      }
      metricsByEnd[report.periodEnd] = coreMetrics(visible, report)
    })
    expect(quarterByEnd).toEqual(expected.quarter)
    expect(yoyByEnd).toEqual(expected.yoy)
    expect(metricsByEnd).toEqual(expected.metrics)
  })
})

describe('点时与更正（口径的几条要点，单独写出来好读）', () => {
  const at = (date: string | null) => asOf(reports, date)
  it('公告当天看不到，第二天才看到（严格早于交易日）', () => {
    expect(at('2024-03-28')).toEqual([])
    expect(at('2024-03-29').map((report) => report.periodEnd)).toEqual(['2023-12-31'])
  })

  it('更正公告当天看到的仍是旧版，之后才是更正版', () => {
    const annual = (date: string) => at(date).find((report) => report.periodEnd === '2024-12-31')
    expect(annual('2025-05-10')?.values.revenue).toBe(420)
    expect(annual('2025-05-10')?.revised).toBe(false)
    expect(annual('2025-05-11')?.values.revenue).toBe(415)
    expect(annual('2025-05-11')?.revised).toBe(true)
  })

  it('缺值是 null，不是 0', () => {
    const h1 = at(null).find((report) => report.periodEnd === '2024-06-30')
    expect(h1?.values.inventory).toBeNull()
    expect(h1?.values.rdExpense).toBeNull()
  })

  it('一季报就是单季；上一期缺了算不出（不拿更早的凑）；跨年不减', () => {
    const quarter = singleQuarter(at(null))
    const of = (end: string) => quarter.find((report) => report.periodEnd === end) as FinancialReport
    expect(of('2026-03-31').values.revenue).toBe(120)
    expect(of('2025-12-31').values.revenue).toBeNull()
    expect(of('2025-12-31').missingPrevious).toBe(true)
    expect(of('2025-06-30').values.revenue).toBe(130)
    expect(of('2025-12-31').values.totalAssets).toBe(1100)
  })

  it('同比的分母 ≤ 0 写 null 并给原因', () => {
    expect(yoy(5, -27)).toEqual({ value: null, reason: 'negativeBase' })
    expect(yoy(5, 0)).toEqual({ value: null, reason: 'zeroBase' })
    expect(yoy(null, 10)).toEqual({ value: null, reason: 'missing' })
    expect(yoy(12, 10).value).toBeCloseTo(0.2, 12)
  })
})

describe('行的解析', () => {
  it('日期按北京时间读：UTC 0 点与北京时间的钟点落在同一天', () => {
    expect(beijingDate(utc('2025-04-28'))).toBe('2025-04-28')
    expect(beijingDate(Date.parse('2025-04-28T18:30:00+08:00'))).toBe('2025-04-28')
    expect(beijingDate(Date.parse('2025-04-28T07:30:00+08:00'))).toBe('2025-04-28')
  })

  it('认不出的行（缺公告日、报告期末不是季末）不收，个数报出来；没给 reportType 的按期末日推', () => {
    const parsed = reportsOf([
      { symbol: 'X', periodEnd: utc('2025-06-30'), announceDate: utc('2025-08-01'), revenue: 1 },
      { symbol: 'X', periodEnd: utc('2025-06-30'), announceDate: null },
      { symbol: 'X', periodEnd: utc('2025-05-31'), announceDate: utc('2025-08-01') },
    ])
    expect(parsed.dropped).toBe(2)
    expect(parsed.reports[0].reportType).toBe('h1')
    expect(parsed.reports[0].values.netIncome).toBeNull()
  })

  it('去年同期跨世纪也对', () => {
    expect(lastYearPeriodEnd('2000-03-31')).toBe('1999-03-31')
  })
})
