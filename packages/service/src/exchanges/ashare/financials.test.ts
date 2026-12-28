// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富 F10 财务报表（cn.financials，#2756）：响应的解析（9201 是空、别的非 0 码与没有 result 是失败）、四张表按报告期合成一行、
// 一律按首次公告日对齐（UPDATE_DATE 不当更正）、缺表的列是 null、不是股票与没有报表报原因、一小时缓存。
// 夹具的列名与日期写法照 2026-12-06 在真接口上读到的形状（600519.SH），数是手写的（不是哪家公司的真数）。
import { describe, expect, it } from 'vite-plus/test'
import { asOf, reportsOf } from '@katanaview/market/cn-financials'
import { CN_FINANCIALS } from '@katanaview/market/wire/cn/financials'
import { WireError } from '@katanaview/market/wire/protocol'
import { createProvider, UpstreamError } from '../http.ts'
import { createFinancials, mergeReports, parseF10 } from './financials.ts'

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const ok = (data: unknown[]) => ({
  version: 'x',
  result: { pages: 1, data, count: data.length },
  success: true,
  message: 'ok',
  code: 0,
})
const EMPTY = { version: null, result: null, success: false, message: 'empty', code: 9201 }
const meta = (period: string, notice: string, update = notice) => ({
  REPORT_DATE: `${period} 00:00:00`,
  NOTICE_DATE: `${notice} 00:00:00`,
  UPDATE_DATE: `${update} 00:00:00`,
})

const INCOME = [
  {
    ...meta('2026-09-30', '2026-10-31'),
    TOTAL_OPERATE_INCOME: 1200.5,
    OPERATE_COST: 400,
    NETPROFIT: 300,
    PARENT_NETPROFIT: 290,
    RESEARCH_EXPENSE: null,
  },
  // 次年同期报告里追溯调整过：上游的数是改过的，首次公告日仍是 2025-10-30。
  {
    ...meta('2025-09-30', '2025-10-30', '2026-10-31'),
    TOTAL_OPERATE_INCOME: 1100,
    OPERATE_COST: 380,
    NETPROFIT: 280,
    PARENT_NETPROFIT: 270,
  },
]
const BALANCE = [
  {
    ...meta('2026-09-30', '2026-10-31'),
    TOTAL_ASSETS: 5000,
    TOTAL_LIABILITIES: 1000,
    TOTAL_PARENT_EQUITY: 3800,
    INVENTORY: '-',
  },
  { ...meta('2025-09-30', '2025-10-30'), TOTAL_ASSETS: 4800, TOTAL_LIABILITIES: 1100, TOTAL_PARENT_EQUITY: 3500 },
]
const CASH = [{ ...meta('2026-09-30', '2026-10-31'), NETCASH_OPERATE: 350, CONSTRUCT_LONG_ASSET: 20 }]
const MAIN = [
  { ...meta('2026-09-30', '2026-10-31'), EPSJB: 2.32, BPS: 30.4, ROEJQ: 7.66, TOTAL_SHARE: 125, A_FREE_SHARE: 125 },
  { ...meta('2025-09-30', '2025-10-30'), EPSJB: 2.16, BPS: 28, ROEJQ: 7.9, TOTAL_SHARE: 125, A_FREE_SHARE: 125 },
]

describe('F10 响应', () => {
  it('9201 是空；别的非 0 码、没有 result 是失败；行不是对象是格式变了', () => {
    expect(parseF10('R', EMPTY)).toEqual([])
    expect(parseF10('R', ok([{ a: 1 }]))).toEqual([{ a: 1 }])
    expect(() => parseF10('R', { code: 500, message: 'busy' })).toThrow(UpstreamError)
    expect(() => parseF10('R', { code: 0, result: null })).toThrow(/格式不对/)
    expect(() => parseF10('R', ok([1]))).toThrow(/格式不对/)
  })
})

describe('四张表合成一行', () => {
  const rows = mergeReports('600519.XSHG', [INCOME, BALANCE, CASH, MAIN])

  it('按报告期从新到旧；日期是那天 UTC 0 点；字段都在标准定义里', () => {
    expect(rows.map((row) => row.periodEnd)).toEqual([day('2026-09-30'), day('2025-09-30')])
    expect(rows[0].announceDate).toBe(day('2026-10-31'))
    const names = new Set(CN_FINANCIALS.fields.map((field) => field.name))
    for (const key of Object.keys(rows[0])) expect(names.has(key), key).toBe(true)
    expect(rows[0]).toMatchObject({
      symbol: '600519.XSHG',
      revenue: 1200.5,
      totalAssets: 5000,
      operatingCashFlow: 350,
      roe: 7.66,
    })
  })

  it('缺的是 null（上游的 null、"-"、这张表没有这一期），不是 0', () => {
    expect(rows[0].rdExpense).toBeNull()
    expect(rows[0].inventory).toBeNull()
    expect(rows[1].operatingCashFlow).toBeNull()
    expect(rows[0].incomeTax).toBeNull()
  })

  it('UPDATE_DATE 晚于 NOTICE_DATE 也不标更正（上游大半的期都这样），公告日是首次公告日；市场包的 asOf 认得出', () => {
    expect(rows[1].revised).toBe(false)
    expect(rows[1].announceDate).toBe(day('2025-10-30'))
    expect(rows[0].revised).toBe(false)
    const { reports, dropped } = reportsOf(rows)
    expect(dropped).toBe(0)
    expect(asOf(reports, '2026-10-31').map((report) => report.periodEnd)).toEqual(['2025-09-30'])
    expect(asOf(reports, '2026-11-02').map((report) => report.reportType)).toEqual(['q3', 'q3'])
  })

  it('报告期认不出是格式变了', () => {
    expect(() => mergeReports('600519.XSHG', [[{ REPORT_DATE: 'soon' }], [], [], []])).toThrow(/格式不对/)
  })
})

describe('取表', () => {
  const make = (answer: (url: URL) => unknown, at = () => day('2026-12-06')) => {
    const urls: URL[] = []
    const fetch = (async (input: string | URL) => {
      const url = new URL(input)
      urls.push(url)
      return new Response(JSON.stringify(answer(url)), { status: 200 })
    }) as typeof globalThis.fetch
    const provider = createProvider({ name: 'f10', gapMs: 0, fetch, sleep: async () => {} })
    return { urls, financials: createFinancials(provider, { url: 'https://f10.test/get', now: at }) }
  }
  const byReport = (url: URL) =>
    ({
      RPT_F10_FINANCE_GINCOME: ok(INCOME),
      RPT_F10_FINANCE_GBALANCE: ok(BALANCE),
      RPT_F10_FINANCE_GCASHFLOW: ok(CASH),
      RPT_F10_FINANCE_MAINFINADATA: ok(MAIN),
    })[url.searchParams.get('reportName') ?? '']

  it('四张表各问一次，代码写成 600519.SH，按报告期倒序；一小时内再要给缓存的', async () => {
    const { urls, financials } = make(byReport)
    const table = await financials.query({ symbol: '600519.XSHG' })
    expect(table.rows).toHaveLength(2)
    expect(urls.map((url) => url.searchParams.get('reportName'))).toEqual([
      'RPT_F10_FINANCE_GINCOME',
      'RPT_F10_FINANCE_GBALANCE',
      'RPT_F10_FINANCE_GCASHFLOW',
      'RPT_F10_FINANCE_MAINFINADATA',
    ])
    expect(urls[0].searchParams.get('filter')).toBe('(SECUCODE="600519.SH")')
    expect(urls[0].searchParams.get('sortTypes')).toBe('-1')
    await financials.query({ symbol: '600519.XSHG' })
    expect(urls).toHaveLength(4)
  })

  it('不是 A 股股票（指数、ETF）不问上游，报原因', async () => {
    const { urls, financials } = make(byReport)
    const error = await financials.query({ symbol: '000001.XSHG' }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WireError)
    expect((error as WireError).reason?.code).toBe('source_unsupported')
    expect(urls).toHaveLength(0)
  })

  it('上游四张表都没有这只票：报原因，不回空表', async () => {
    const { financials } = make(() => EMPTY)
    await expect(financials.query({ symbol: '920999.BJSE' })).rejects.toThrow(/没有 920999\.BJSE 的财务报表/)
  })
})
