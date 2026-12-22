// SPDX-License-Identifier: AGPL-3.0-only
// AI 财务分析取数口径的金样例（#3009）：cn-fin-analysis.vectors.json 由 packages/market/scripts/cn_fin_analysis_reference.py
// （照同一口径另写的 Python 参考实现）读 cn-fin-analysis-scenario.json 跑出；这里把同一份报告当数据集的行喂给 TS 实现，逐位对上（toEqual，不放容差）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_fin_analysis_reference.py`，再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow } from './wire/dataset'
import { asOf, reportsOf, singleQuarter } from './cn-financials'
import {
  cnSecurityOf,
  finFact,
  periodCoverage,
  previousQuarterEnd,
  riskWarningOf,
  type FinFactRef,
} from './cn-fin-analysis'
import vectors from './cn-fin-analysis.vectors.json'

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`)
const rows: DatasetRow[] = vectors.reports.map((report) => ({
  symbol: vectors.symbol,
  periodEnd: utc(report.periodEnd),
  announceDate: utc(report.announceDate),
  revised: report.revised,
  ...report.values,
}))
const { reports } = reportsOf(rows)

describe('AI 财务分析的取数（Python 参考实现跑出的金样例）', () => {
  it.each(vectors.cases)('交易日 $date：每处引用的值、原因、口径与用到的报告期都和参考实现一致', (expected) => {
    const cumulative = asOf(reports, expected.date)
    const book = { cumulative, quarter: singleQuarter(cumulative) }
    const facts = vectors.facts.map((ref) => finFact(book, ref as FinFactRef))
    expect(facts).toEqual(expected.facts)
  })

  it.each(vectors.cases)('交易日 $date：覆盖说明（有哪几期、缺哪几期、应披露期）和参考实现一致', (expected) => {
    const cumulative = asOf(reports, expected.date)
    for (const [window, coverage] of Object.entries(expected.coverage))
      expect(periodCoverage(cumulative, expected.date, Number(window))).toEqual(coverage)
  })

  it.each(vectors.risk)('简称「$name」的风险警示是 $risk', ({ name, risk }) => {
    expect(riskWarningOf(name)).toBe(risk)
  })

  it.each(vectors.codes)('代码「$text」认成 $security', ({ text, security }) => {
    expect(cnSecurityOf(text)).toEqual(security)
  })
})

describe('口径的几条要点（单独写出来好读）', () => {
  it('一季报的上一季是去年四季度；不是季末的认不出', () => {
    expect(previousQuarterEnd('2026-03-31')).toBe('2025-12-31')
    expect(previousQuarterEnd('2026-09-30')).toBe('2026-06-30')
    expect(previousQuarterEnd('2026-05-31')).toBeNull()
  })

  it('更正公告之后，引同一期拿的是更正版的数，来源标更正', () => {
    const before = asOf(reports, '2026-08-25')
    const after = asOf(reports, '2026-09-16')
    const ref: FinFactRef = { field: 'revenue', period: '2026-06-30' }
    const old = finFact({ cumulative: before, quarter: singleQuarter(before) }, ref)
    const fixed = finFact({ cumulative: after, quarter: singleQuarter(after) }, ref)
    expect(old.value).toBe(250)
    expect(old.sources[0].revised).toBe(false)
    expect(fixed.value).toBe(245)
    expect(fixed.sources[0]).toMatchObject({ revised: true, announceDate: '2026-09-15' })
  })

  it('单季的同比、环比：sources 记下相减用到的每一份累计报告（本期、同年上一期、基期、基期的上一期），去重（#3011 评审）', () => {
    const cumulative = asOf(reports, null)
    const book = { cumulative, quarter: singleQuarter(cumulative) }
    const ends = (ref: FinFactRef) => finFact(book, ref).sources.map((source) => source.periodEnd)
    // 一季报的环比：本季就是一季报，上一季（去年四季度）= 去年年报 − 去年三季报。
    expect(ends({ field: 'netIncomeParent', period: '2026-03-31', basis: 'quarter', measure: 'qoq' })).toEqual([
      '2026-03-31',
      '2025-12-31',
      '2025-09-30',
    ])
    // 四季度的同比：本季 = 年报 − 三季报，去年四季度 = 去年年报 − 去年三季报。
    expect(ends({ field: 'netIncomeParent', period: '2025-12-31', basis: 'quarter', measure: 'yoy' })).toEqual([
      '2025-12-31',
      '2025-09-30',
      '2024-12-31',
      '2024-09-30',
    ])
  })

  it('中间缺一期：缺的那期单列，后一期的单季算不出（原因是缺上一期，不拿更早的凑）', () => {
    const cumulative = asOf(reports, null)
    expect(periodCoverage(cumulative, null).missing).toEqual(['2025-06-30'])
    const q3 = finFact(
      { cumulative, quarter: singleQuarter(cumulative) },
      { field: 'netIncomeParent', period: '2025-09-30', basis: 'quarter' },
    )
    expect(q3).toMatchObject({ value: null, reason: 'missingPrevious' })
  })
})
