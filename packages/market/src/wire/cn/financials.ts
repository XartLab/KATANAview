// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'

// A 股财务报表的标准数据集 cn.financials（#2756，TSP C01–C03）：一只票的各报告期，一行一份报告的一版。
// 口径照 tick-stock-panel（shy3130/tick-stock-panel@51f09291，MIT）的 backend/app/backtest/fundamentals.py 文件头与
// backend/app/services/financial_sync.py 的 FINANCIAL_TABLES（核心指标、利润表、资产负债表、现金流量表、股本），2026-12-06 读；字段名是我们的，不照抄。
// - periodEnd 报告期末日（3-31、6-30、9-30、12-31），announceDate 这一版公开的日子；两者都是那一天 UTC 0 点的毫秒（按配置接的源的 date 写法，#193 的约定）。
// - 同一报告期可以有几行（更正公告）：每行一版，revised 标更正版，announceDate 是这一版公开的日子。上游只留最新一版的（东方财富），
//   revised 表示上游的数后来改过、更正前的数拿不到，announceDate 仍是首次公告日（回放时这一期有前视偏差，来源说明里写明）。
// - 点时（PIT）不在这里做：取表给的是到取表时刻为止已经公开的全部版本，交易日 D 能看到哪一版由 cn-financials.ts 的 asOf 定（严格早于 D 公告的）。
// - 利润表、现金流量表的金额是年初到报告期末的累计（上游就这么报）；资产负债表与股本是报告期末那一刻的数。单季、同比在 cn-financials.ts 里算。
// - 缺的是 null，不填 0（资产负债率 0 会被当成最优杠杆，TSP fundamentals.py 文件头）。
// 名字与列名用英文（决策记录 0034）。金额单位元（CNY），股本单位股，每股的是元；roe 照上游写 %（12.3 表示 12.3%）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const money = (name: string, label: string) => field(name, label, 'number', 'value', CNY)

/** 报告类型：一季报、中报（半年报）、三季报、年报。 */
export const CN_REPORT_TYPES = ['q1', 'h1', 'q3', 'annual'] as const
export type CnReportType = (typeof CN_REPORT_TYPES)[number]

/** 利润表（年初累计，元）。eps 是基本每股收益（元，同样是累计）。 */
export const CN_INCOME_FIELDS = [
  'revenue',
  'operatingCost',
  'sellingExpense',
  'adminExpense',
  'rdExpense',
  'financeExpense',
  'operatingProfit',
  'totalProfit',
  'incomeTax',
  'netIncome',
  'netIncomeParent',
  'netIncomeDeducted',
] as const

/** 资产负债表（报告期末，元）。 */
export const CN_BALANCE_FIELDS = [
  'totalAssets',
  'currentAssets',
  'cash',
  'receivables',
  'inventory',
  'totalLiabilities',
  'currentLiabilities',
  'equityParent',
  'totalEquity',
] as const

/** 现金流量表（年初累计，元）。capex 是购建固定资产、无形资产和其他长期资产支付的现金（正数是付出去的）。 */
export const CN_CASH_FLOW_FIELDS = [
  'operatingCashFlow',
  'investingCashFlow',
  'financingCashFlow',
  'capex',
  'netCashChange',
] as const

/** 股本（报告期末，股）。 */
export const CN_SHARE_FIELDS = ['totalShares', 'floatShares'] as const

/** 上游直接给的指标：基本每股收益（元，累计）、每股净资产（元）、加权平均净资产收益率（%，累计，不年化）。上游没给就是 null，由 cn-financials.ts 按报表推算并标出。 */
export const CN_UPSTREAM_METRIC_FIELDS = ['eps', 'bps', 'roe'] as const

/** 年初累计的科目（单季 = 本期累计 − 同一年上一期累计）。 */
export const CN_FLOW_FIELDS: readonly string[] = [...CN_INCOME_FIELDS, ...CN_CASH_FLOW_FIELDS, 'eps']

export const cnFinancialsParams = z
  .object({
    /** 品种编号（605990.XSHG）。只有股票有报表；ETF、指数回原因。 */
    symbol: z.string().regex(/^\d{6}\.[A-Z]+$/),
  })
  .strict()
export type CnFinancialsParams = z.infer<typeof cnFinancialsParams>

/**
 * 一只票的财务报表：一行一份报告的一版，按 periodEnd 从新到旧、同一期按 announceDate 从早到晚。
 * 取表时刻还没公开的版本不在表里；表里有的不一定在交易日 D 可见（见文件头的 PIT）。
 */
export const CN_FINANCIALS: DatasetDefinition<typeof cnFinancialsParams> = {
  id: 'cn.financials',
  name: 'Financial statements',
  shape: 'table',
  params: cnFinancialsParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('periodEnd', 'Period end', 'time', 'time'),
    field('announceDate', 'Announced', 'time', 'time'),
    field('reportType', 'Report type', 'text', 'category'),
    field('revised', 'Revised', 'boolean', 'category'),
    money('revenue', 'Revenue'),
    money('operatingCost', 'Cost of revenue'),
    money('sellingExpense', 'Selling expenses'),
    money('adminExpense', 'Administrative expenses'),
    money('rdExpense', 'R&D expenses'),
    money('financeExpense', 'Finance expenses'),
    money('operatingProfit', 'Operating profit'),
    money('totalProfit', 'Profit before tax'),
    money('incomeTax', 'Income tax'),
    money('netIncome', 'Net income'),
    money('netIncomeParent', 'Net income attributable to parent'),
    money('netIncomeDeducted', 'Net income excluding non-recurring items'),
    money('totalAssets', 'Total assets'),
    money('currentAssets', 'Current assets'),
    money('cash', 'Cash and equivalents'),
    money('receivables', 'Accounts receivable'),
    money('inventory', 'Inventory'),
    money('totalLiabilities', 'Total liabilities'),
    money('currentLiabilities', 'Current liabilities'),
    money('equityParent', 'Equity attributable to parent'),
    money('totalEquity', 'Total equity'),
    money('operatingCashFlow', 'Operating cash flow'),
    money('investingCashFlow', 'Investing cash flow'),
    money('financingCashFlow', 'Financing cash flow'),
    money('capex', 'Capital expenditure'),
    money('netCashChange', 'Net change in cash'),
    field('totalShares', 'Total shares', 'number', 'value', 'shares'),
    field('floatShares', 'Float shares', 'number', 'value', 'shares'),
    money('eps', 'Basic EPS'),
    money('bps', 'Book value per share'),
    field('roe', 'Weighted ROE', 'number', 'percent', '%'),
  ],
}
