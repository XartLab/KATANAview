// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { asOf, coreMetrics, reportsOf, singleQuarter } from '../cn-financials'
import { CN_FINANCIALS } from '../wire/cn/financials'
import { querySimCnFinancials, simFinancialRows, SIM_FINANCIAL_SYMBOLS } from './cn-financials'

const at = (text: string) => ({ now: () => Date.parse(`${text}+08:00`) })
const reports = (ref: string, today: string) => reportsOf(simFinancialRows(ref, today)).reports

describe('模拟财务报表（cn.financials）', () => {
  it('只给到服务时钟那天为止已经公告的版本：公告当天就在表里', async () => {
    const before = await querySimCnFinancials(at('2026-10-26T20:00:00'), CN_FINANCIALS.id, { symbol: '605990.XSHG' })
    const same = await querySimCnFinancials(at('2026-10-27T20:00:00'), CN_FINANCIALS.id, { symbol: '605990.XSHG' })
    const q3 = Date.parse('2026-09-30T00:00:00Z')
    expect(before.rows.some((row) => row.periodEnd === q3)).toBe(false)
    expect(same.rows.some((row) => row.periodEnd === q3)).toBe(true)
    // 表里有，按点时口径当天还看不见，第二天才看见。
    const { reports: parsed } = reportsOf(same.rows)
    expect(asOf(parsed, '2026-10-27')[0].periodEnd).toBe('2026-06-30')
    expect(asOf(parsed, '2026-10-28')[0].periodEnd).toBe('2026-09-30')
  })

  it('每一行的字段都在标准定义里，数是时间的纯函数', () => {
    const names = new Set(CN_FINANCIALS.fields.map((field) => field.name))
    for (const symbol of SIM_FINANCIAL_SYMBOLS)
      for (const row of simFinancialRows(symbol, '2026-12-06'))
        for (const key of Object.keys(row)) expect(names.has(key), `${symbol} ${key}`).toBe(true)
    expect(simFinancialRows('605990.XSHG', '2026-12-06')).toEqual(simFinancialRows('605990.XSHG', '2026-12-06'))
  })

  it('最坏情况都在：一百多期、更正公告、缺期、只有一期、一直亏损、扭亏', () => {
    const big = reports('605990.XSHG', '2026-12-06')
    expect(asOf(big, null).length).toBeGreaterThan(100)
    const annual = big.filter((report) => report.periodEnd === '2025-12-31')
    expect(annual.map((report) => [report.announceDate, report.revised])).toEqual([
      ['2026-03-27', false],
      ['2026-04-30', true],
    ])
    expect(annual[1].values.revenue! < annual[0].values.revenue!).toBe(true)

    const gap = asOf(reports('004998.XSHE', '2026-12-06'), null)
    expect(gap.some((report) => report.periodEnd === '2024-09-30')).toBe(false)
    expect(singleQuarter(gap).find((report) => report.periodEnd === '2024-12-31')?.missingPrevious).toBe(true)

    expect(asOf(reports('920999.BJSE', '2026-12-06'), null).map((report) => report.periodEnd)).toEqual(['2026-06-30'])

    const loss = asOf(reports('689990.XSHG', '2026-12-06'), null)
    const lossMetrics = coreMetrics(loss, loss[0])
    expect(lossMetrics.netIncomeParentYoy.reason).toBe('negativeBase')
    expect(lossMetrics.cashToProfit.reason).toBe('negativeBase')
    expect(loss[0].values.inventory).toBeNull()

    const st = asOf(reports('004997.XSHE', '2026-12-06'), null)
    const turnaround = st.find((report) => report.periodEnd === '2025-12-31')!
    expect(coreMetrics(st, turnaround).netIncomeParentYoy.reason).toBe('negativeBase')
    expect(coreMetrics(st, turnaround).debtRatio.value).toBeGreaterThan(0.9)

    const derived = asOf(reports('309790.XSHE', '2026-12-06'), null)
    expect(coreMetrics(derived, derived[0]).roe.derived).toBe(true)
  })

  it('不是模拟 A 股的股票、参数不对，都报原因', async () => {
    await expect(
      querySimCnFinancials(at('2026-10-27T20:00:00'), CN_FINANCIALS.id, { symbol: '000001.XSHG' }),
    ).rejects.toThrow(/000001\.XSHG/)
    await expect(querySimCnFinancials(at('2026-10-27T20:00:00'), CN_FINANCIALS.id, {})).rejects.toThrow()
  })
})
