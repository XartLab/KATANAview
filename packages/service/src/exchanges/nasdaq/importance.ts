// SPDX-License-Identifier: AGPL-3.0-only
// 经济日历事件的重要度：Nasdaq 不给，这里按事件名分档，是 KATANA 自己的分类，不是数据商的评级（数据集的来源说明里写明了）。
// 档位的意思：high 是常常带动全市场的（央行利率决议与发布会、非农、CPI 与 PCE、GDP、失业率、零售销售、ISM 制造业与服务业 PMI、央行行长讲话），
// medium 是行业与分项数据（其余 PMI、PPI、贸易、工业产出、信心指数、周度失业金与就业、房地产、能源库存、央行官员讲话），其余（国债拍卖、假日、统计类杂项）是 low。
// 只看事件名，不分国家：同名事件在小国也是同一档。规则按 2026-10 的 500 多个事件名调过；漏分的落到 low，不会冒充高档。

import type { Importance } from '@katanaview/market/wire/macro'

const HIGH: readonly RegExp[] = [
  /interest rate decision/i,
  /\brate statement\b/i,
  /monetary policy (assessment|report|statement)/i,
  /loan prime rate/i,
  /^fomc (statement|press conference|meeting minutes)/i,
  /non-?farm payrolls?/i,
  /^(core )?cpi\b/i,
  /pce price index/i,
  /^gdp( monthly)?$/i,
  /^unemployment rate/i,
  /^retail sales$/i,
  /^ism (manufacturing|non-manufacturing) pmi/i,
  /(fed chair|ecb president|boe gov|boj gov|boc gov|rba gov|snb chairman)\b.*speaks/i,
]

const MEDIUM: readonly RegExp[] = [
  /\bpmi\b/i,
  /\bppi\b/i,
  /trade balance/i,
  /industrial production/i,
  /(consumer|business|household|investor) confidence/i,
  /sentiment|zew|ifo\b|tankan/i,
  /jobless claims|employment change|claimant count|jolts|adp employment/i,
  /housing starts|building permits|existing home sales|new home sales|pending home sales|house price index/i,
  /\bhicp\b|^core ppi|retail sales/i,
  /crude oil inventories|natural gas storage/i,
  /current account|budget balance|durable goods|durables|factory orders/i,
  /\bspeaks\b|\bminutes\b|beige book/i,
]

export function classifyImportance(event: string): Importance {
  if (HIGH.some((rule) => rule.test(event))) return 'high'
  if (MEDIUM.some((rule) => rule.test(event))) return 'medium'
  return 'low'
}
