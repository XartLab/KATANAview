// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富 F10 的财务报表（#2756）：一只票的利润表、资产负债表、现金流量表与主要指标，换成 market wire/cn/financials.ts 的标准数据集 cn.financials。
// 接口是东方财富个股 F10「财务分析」页取数用的数据中心（datacenter.eastmoney.com/securities/api/data/v1/get），公开、免登录、不是官方接口；
// 报表名、列名与响应形状 2026-12-06 在真接口上读（600519.SH、601398.SH、不存在的代码），照事实自己写：
//   - RPT_F10_FINANCE_GINCOME（利润表）、RPT_F10_FINANCE_GBALANCE（资产负债表）、RPT_F10_FINANCE_GCASHFLOW（现金流量表）、
//     RPT_F10_FINANCE_MAINFINADATA（主要指标：EPSJB 基本每股收益、BPS、ROEJQ 加权 ROE %、TOTAL_SHARE、A_FREE_SHARE）；
//   - filter=(SECUCODE="600519.SH")，一行一个报告期，REPORT_DATE 报告期末、NOTICE_DATE 首次公告日、UPDATE_DATE 上游最后改数的日子（都是 "YYYY-MM-DD 00:00:00"）；
//   - 没有这只票：code=9201「返回数据为空」，result 是 null；别的非 0 码是失败。一页 200 行装得下（600519 自 1998 年起 104 期）。
// 上游只留每期的最新一版，更正前的数拿不到：这里一律按首次公告日（NOTICE_DATE）对齐、revised 写 false，回放时改过数的期有轻微前视偏差（来源说明里写明）。
// 没有拿 UPDATE_DATE 晚于 NOTICE_DATE 当「更正过」：2026-12-06 在真接口上看，600519 的 104 期里 75 期、300750 的 42 期里 36 期都是这样
// （次年同期报告出来时上一年同期的记录普遍被动过，数不一定变），按它标会让大半的期都挂「更正」，不可信；也没有改按 UPDATE_DATE 对齐，那样几乎每一期都要到次年才出现。
// 四张表按报告期合成一行：某张表缺这一期，那几列是 null（不拿别期顶）；公告日取利润表的，没有利润表取别的表的。
// 请求走东方财富那一族的串行队列（http.ts 的 provider，限频、熔断）；同一只票一小时内再要给缓存的（报表一季度才变一次）。

import { CN_FINANCIALS } from '@katanaview/market/wire/cn/financials'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { boardOf } from '@katanaview/market/rules'
import { parseRef, type AshareSymbol } from './symbols.ts'

export const EASTMONEY_F10_URL = 'https://datacenter.eastmoney.com/securities/api/data/v1/get'

/** 上游说「没有数据」的码（同 datacenter-web，龙虎榜 dragon-tiger.ts）。 */
const NO_DATA = 9201
/** 一页多少行：上游自 1990 年代起每季一期，200 期够五十年。 */
const PAGE_SIZE = 200
/** 同一只票的表缓存多久：报表一季度才变一次，一小时再问一次足够（没有实测上游多快更新，取的是保守值）。 */
const CACHE_MS = 3_600_000

const SUFFIX: Record<AshareSymbol['venue'], string> = { XSHG: 'SH', XSHE: 'SZ', BJSE: 'BJ' }

type Report = { name: string; columns: Readonly<Record<string, string>> }

/** 四张表：上游列名 → 标准字段。 */
const REPORTS: readonly Report[] = [
  {
    name: 'RPT_F10_FINANCE_GINCOME',
    columns: {
      TOTAL_OPERATE_INCOME: 'revenue',
      OPERATE_COST: 'operatingCost',
      SALE_EXPENSE: 'sellingExpense',
      MANAGE_EXPENSE: 'adminExpense',
      RESEARCH_EXPENSE: 'rdExpense',
      FINANCE_EXPENSE: 'financeExpense',
      OPERATE_PROFIT: 'operatingProfit',
      TOTAL_PROFIT: 'totalProfit',
      INCOME_TAX: 'incomeTax',
      NETPROFIT: 'netIncome',
      PARENT_NETPROFIT: 'netIncomeParent',
      DEDUCT_PARENT_NETPROFIT: 'netIncomeDeducted',
    },
  },
  {
    name: 'RPT_F10_FINANCE_GBALANCE',
    columns: {
      TOTAL_ASSETS: 'totalAssets',
      TOTAL_CURRENT_ASSETS: 'currentAssets',
      MONETARYFUNDS: 'cash',
      ACCOUNTS_RECE: 'receivables',
      INVENTORY: 'inventory',
      TOTAL_LIABILITIES: 'totalLiabilities',
      TOTAL_CURRENT_LIAB: 'currentLiabilities',
      TOTAL_PARENT_EQUITY: 'equityParent',
      TOTAL_EQUITY: 'totalEquity',
    },
  },
  {
    name: 'RPT_F10_FINANCE_GCASHFLOW',
    columns: {
      NETCASH_OPERATE: 'operatingCashFlow',
      NETCASH_INVEST: 'investingCashFlow',
      NETCASH_FINANCE: 'financingCashFlow',
      CONSTRUCT_LONG_ASSET: 'capex',
      CCE_ADD: 'netCashChange',
    },
  },
  {
    name: 'RPT_F10_FINANCE_MAINFINADATA',
    columns: { EPSJB: 'eps', BPS: 'bps', ROEJQ: 'roe', TOTAL_SHARE: 'totalShares', A_FREE_SHARE: 'floatShares' },
  },
]

const META = ['REPORT_DATE', 'NOTICE_DATE']

export const financialsSpec = (): DatasetSpec =>
  describeDataset(CN_FINANCIALS, {
    refresh: { kind: 'interval', seconds: 3600 },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney F10 public data (not an official API); keeps only the latest version of each period, aligned to the first announcement date (corrections are not tracked)',
    },
  })

const changed = (report: string) =>
  new UpstreamError(`东方财富财务报表 ${report} 的格式不对，接口可能变了`, 'format_changed')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** "2026-09-30 00:00:00" → 那天 UTC 0 点的毫秒；认不出是 null。 */
function dateOf(value: unknown): number | null {
  const match = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})/.exec(value) : null
  return match ? Date.parse(`${match[1]}T00:00:00Z`) : null
}

/** 一张表的响应 → 行；code=9201 是空，别的非 0 码、没有 result 都抛 UpstreamError。 */
export function parseF10(report: string, payload: unknown): Record<string, unknown>[] {
  const body = payload as { code?: unknown; message?: unknown; result?: unknown } | null
  if (!body || typeof body !== 'object') throw changed(report)
  const code = num(body.code)
  if (code === NO_DATA) return []
  if (code === null) throw changed(report)
  if (code !== 0)
    throw new UpstreamError(
      `东方财富财务报表 ${report} 回了错误码 ${code}：${JSON.stringify(typeof body.message === 'string' ? body.message : '')}`,
    )
  const result = body.result as { data?: unknown } | null | undefined
  if (!result || typeof result !== 'object' || !Array.isArray(result.data)) throw changed(report)
  if (result.data.some((item) => !item || typeof item !== 'object')) throw changed(report)
  return result.data as Record<string, unknown>[]
}

/** 四张表（次序同 REPORTS）的行 → 标准数据集的行，按报告期从新到旧。 */
export function mergeReports(ref: string, tables: readonly (readonly Record<string, unknown>[])[]): DatasetRow[] {
  type Merged = {
    periodEnd: number
    announceDate: number | null
    values: Record<string, number | null>
  }
  const byPeriod = new Map<number, Merged>()
  tables.forEach((rows, index) => {
    const report = REPORTS[index]
    for (const item of rows) {
      const periodEnd = dateOf(item.REPORT_DATE)
      if (periodEnd === null) throw changed(report.name)
      const notice = dateOf(item.NOTICE_DATE)
      let merged = byPeriod.get(periodEnd)
      if (!merged) {
        merged = { periodEnd, announceDate: null, values: {} }
        byPeriod.set(periodEnd, merged)
      }
      // 公告日取第一张有这一期的表（利润表在最前）。
      if (merged.announceDate === null) merged.announceDate = notice
      for (const [upstream, name] of Object.entries(report.columns)) merged.values[name] = num(item[upstream])
    }
  })
  const fields = CN_FINANCIALS.fields.map((field) => field.name)
  return [...byPeriod.values()]
    .filter((merged) => merged.announceDate !== null)
    .toSorted((a, b) => b.periodEnd - a.periodEnd)
    .map((merged) => {
      const row: DatasetRow = {}
      for (const name of fields) row[name] = merged.values[name] ?? null
      return {
        ...row,
        symbol: ref,
        periodEnd: merged.periodEnd,
        announceDate: merged.announceDate,
        reportType: null,
        revised: false,
      }
    })
}

export type FinancialsOptions = { url?: string; now?: () => number }

export function createFinancials(provider: Provider, options: FinancialsOptions = {}) {
  const url = options.url ?? EASTMONEY_F10_URL
  const now = options.now ?? Date.now
  const cache = new Map<string, { at: number; table: Promise<DatasetTable> }>()

  const fetchReport = (report: Report, secucode: string) => {
    const query = new URLSearchParams({
      reportName: report.name,
      columns: [...META, ...Object.keys(report.columns)].join(','),
      filter: `(SECUCODE="${secucode}")`,
      pageNumber: '1',
      pageSize: String(PAGE_SIZE),
      sortColumns: 'REPORT_DATE',
      sortTypes: '-1',
    })
    return provider.request(`${url}?${query.toString()}`, (body) => parseF10(report.name, decodeJson(body)))
  }

  async function load(ref: string, symbol: AshareSymbol): Promise<DatasetTable> {
    const secucode = `${symbol.code}.${SUFFIX[symbol.venue]}`
    // 串行队列里一张一张取（同一个 provider 本来就排队）。不接调用方的取消：几个面板共用这一次请求与缓存，一个面板关了不该打断别人的。
    const tables: Record<string, unknown>[][] = []
    for (const report of REPORTS) tables.push(await fetchReport(report, secucode))
    const rows = mergeReports(ref, tables)
    if (rows.length === 0) {
      // 上游四张表都说没有：不回空表冒充「没有报表」，写原因（新股还没出第一份报告，或上游没收这只票）。
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文拼进失败原因，同这个连接器别处的写法，不进界面的翻译
      const text = `东方财富没有 ${ref} 的财务报表（新股还没出报告，或上游没收这只票）`
      throw new WireError('source_error', text, { code: 'not_ready', text })
    }
    const at = now()
    return {
      dataset: CN_FINANCIALS.id,
      asOf: at,
      availableAt: at,
      source: { provider: 'eastmoney', fallback: false },
      rows,
    }
  }

  return {
    query(params: Record<string, unknown>): Promise<DatasetTable> {
      const parsed = CN_FINANCIALS.params.safeParse(params)
      if (!parsed.success)
        return Promise.reject(new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`))
      const ref = parsed.data.symbol
      const symbol = parseRef(ref)
      if (!symbol || !boardOf(symbol.venue, symbol.code))
        return Promise.reject(
          new WireError('source_error', `${ref} 不是 A 股股票，没有财务报表`, {
            code: 'source_unsupported',
            text: `${ref} 不是 A 股股票，没有财务报表`,
          }),
        )
      const at = now()
      const held = cache.get(ref)
      if (held && at - held.at < CACHE_MS) return held.table
      const table = load(ref, symbol)
      const entry = { at, table }
      cache.set(ref, entry)
      table.catch(() => {
        if (cache.get(ref) === entry) cache.delete(ref)
      })
      return table
    },
  }
}
