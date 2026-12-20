// SPDX-License-Identifier: AGPL-3.0-only
// 自选财务列读数的金样例（#2851）：cn-fin-reading.vectors.json 由 packages/market/scripts/cn_fin_reading_reference.py（照口径另写的 Python 参考实现）
// 读 cn-fin-reading-scenario.json 跑出；这里把同一份报告当数据集的行喂给 TS 实现，逐位对上（toEqual，不放容差）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_fin_reading_reference.py`，再 `pnpm exec vp check --fix` 那个 JSON（格式化只改换行），再跑这个测试。
// PB 另跟 TSP 的 attach_fundamental_factors 对拍过（同一脚本加 --tsp，要 polars），结果与差异的原因写在脚本与 PR #2851 里。
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow } from './wire/dataset'
import { reportsOf, type FinancialReport } from './cn-financials'
import { duePeriodEnd, finReading } from './cn-fin-reading'
import vectors from './cn-fin-reading.vectors.json'

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`)

const bySymbol = new Map<string, FinancialReport[]>(
  vectors.companies.map((company) => {
    const rows: DatasetRow[] = company.reports.map((report) => ({
      symbol: company.symbol,
      periodEnd: utc(report.periodEnd),
      announceDate: utc(report.announceDate),
      revised: report.revised,
      ...report.values,
    }))
    const { reports, dropped } = reportsOf(rows)
    expect(dropped).toBe(0)
    return [company.symbol, reports]
  }),
)

describe('财务列读数的金样例（Python 参考实现跑出）', () => {
  it.each(vectors.cases)('$symbol 在 $date、价 $price：十格的数、原因、用到的期都和参考实现一致', (expected) => {
    const reports = bySymbol.get(expected.symbol) ?? []
    expect(finReading(reports, expected.price, expected.date)).toEqual(expected.reading)
  })
})

describe('口径的几条要点（单独写出来好读）', () => {
  const read = (symbol: string, date: string | null, price: number | null = 10) =>
    finReading(bySymbol.get(symbol) ?? [], price, date)

  it('公告当天看不到，第二天才算；年报与一季报同日公告，取一季报（报告期新的那一期）', () => {
    expect(read('000100.XSHE', '2025-04-25').latest?.periodEnd).toBe('2024-09-30')
    expect(read('000100.XSHE', '2025-04-26').latest?.periodEnd).toBe('2025-03-31')
  })

  it('PE(TTM) = 价 ÷（最新累计 + 去年年报 − 去年同期）每股；年报那期就是年报自己', () => {
    const q1 = read('000100.XSHE', '2025-04-26', 9.6).cells.peTtm
    expect(q1.ttm?.netIncomeParent).toBe(12.7 + 46.5 - 11)
    expect(q1.sources.map((item) => item.periodEnd)).toEqual(['2025-03-31', '2024-12-31', '2024-03-31'])
    const annual = read('000100.XSHE', '2024-03-29', 8.2).cells.peTtm
    expect(annual.value).toBe(8.2 / (41 / 100))
    expect(annual.sources).toHaveLength(1)
  })

  it('更正公告之后用更正版拼 TTM', () => {
    const before = read('000100.XSHE', '2025-06-10').cells.peTtm
    const after = read('000100.XSHE', '2025-06-11').cells.peTtm
    expect(before.ttm?.netIncomeParent).toBe(12.7 + 46.5 - 11)
    expect(after.ttm?.netIncomeParent).toBe(12.7 + 44.9 - 11)
    expect(after.sources[1]).toEqual({ periodEnd: '2024-12-31', announceDate: '2025-06-10', revised: true })
  })

  it('亏损写 loss，不给负 PE；拼不齐四季写缺哪几期', () => {
    expect(read('000200.XSHE', '2025-09-01').cells.peTtm).toMatchObject({ value: null, reason: 'loss' })
    expect(read('000300.XSHE', '2025-09-01').cells.peTtm).toMatchObject({
      value: null,
      reason: 'ttmIncomplete',
      missingPeriods: ['2024-12-31', '2024-06-30'],
    })
  })

  it('每股净资产 ≤ 0 不算 PB；没有价不算 PE、PB；没有报告的十格都写 noReports', () => {
    expect(read('000400.XSHE', '2025-04-23').cells.pb).toMatchObject({ value: null, reason: 'negativeBase' })
    expect(read('000100.XSHE', '2025-09-01', null).cells.pb.reason).toBe('noPrice')
    expect(read('000100.XSHE', '2025-09-01', 0).cells.peTtm.reason).toBe('noPrice')
    const none = read('000300.XSHE', '2025-08-26')
    expect(Object.values(none.cells).every((cell) => cell.reason === 'noReports')).toBe(true)
  })

  it('总股本缺了算不出每股（PE 写 missing），不拿上一期的股本顶', () => {
    const reports = (bySymbol.get('000100.XSHE') ?? []).map((report) =>
      report.periodEnd === '2025-06-30' ? { ...report, values: { ...report.values, totalShares: null } } : report,
    )
    expect(finReading(reports, 10, '2025-09-01').cells.peTtm).toMatchObject({ value: null, reason: 'missing' })
  })

  it('最新一期比应披露期旧就标 stale（过了三季报截止日还只有中报）', () => {
    expect(read('000100.XSHE', '2025-09-01').stale).toBe(false)
    expect(read('000100.XSHE', '2025-11-03')).toMatchObject({ due: '2025-09-30', stale: true })
  })

  it('应披露期按法定截止日：截止日当天还不算过期，第二天才算', () => {
    expect(duePeriodEnd('2025-04-30')).toBe('2024-09-30')
    expect(duePeriodEnd('2025-05-01')).toBe('2025-03-31')
    expect(duePeriodEnd('2025-08-31')).toBe('2025-03-31')
    expect(duePeriodEnd('2025-09-01')).toBe('2025-06-30')
    expect(duePeriodEnd('2025-11-01')).toBe('2025-09-30')
    expect(duePeriodEnd('2026-01-05')).toBe('2025-09-30')
  })
})
