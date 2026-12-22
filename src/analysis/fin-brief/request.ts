// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { FIN_BASES, FIN_MEASURES, type FinCoverage } from '@katanaview/market/cn-fin-analysis'
import { CORE_METRICS, FINANCIAL_VALUE_FIELDS } from '@katanaview/market/cn-financials'
import { coverageNotes, periodOf } from './notes'

// 「AI 财务分析」发给 Agent 的那段话（#3009）：要哪只票、按哪一期写、能引哪些期与科目、怎么交稿。纯函数，时间与覆盖从外面给。
// 跟 TSP 的不同（backend/app/services/financial_analyzer.py 的 _build_user_prompt，2fcd397）：TSP 把最新 4 期的原始行塞进提示词，
// 由模型自己抄数；这里只给「能引什么」，数由平台按引用取。不写买卖建议这条照 TSP 的系统提示与 H08（#2378）的说法。

/** 机器行：模拟 Agent 按它认这是财务分析的请求（connections/agent/alice-sim.ts）。 */
export const finRequestLine = (symbol: string, latest: string, periods: readonly string[]): string =>
  `katana-brief module=financials symbol=${symbol} latest=${latest} periods=${periods.join(',')}`

export function finRequest({
  symbol,
  name,
  coverage,
}: {
  symbol: string
  name: string | null
  coverage: FinCoverage
}): string {
  const latest = coverage.latest?.periodEnd ?? ''
  const who = name ? t`${name}（${symbol}）` : symbol
  const notes = coverageNotes(coverage)
  const periods = coverage.present.map((item) =>
    item.revised
      ? t`- ${item.periodEnd}（${periodOf(item.periodEnd)}，${item.announceDate} 公告，更正版）`
      : t`- ${item.periodEnd}（${periodOf(item.periodEnd)}，${item.announceDate} 公告）`,
  )
  return [
    t`请给 ${who} 写一份 AI 财务分析，按 ${periodOf(latest)} 写，放进 KATANA。`,
    t`用 katana-brief 代码块交稿，module 写 financials，格式见 llms.txt 的「Write briefs」一节：分摘要（summary）、关注点（focus）、风险（risks）三块；句式里不写数字，每个数都用槽位引 cn.financials 的某一期，由 KATANA 取数并标报告期；取不到的数不要编，KATANA 会单列成数据缺口。口径说明由 KATANA 写。`,
    t`只描述财务状况与依据，不写买入、卖出、仓位、目标价这类建议。`,
    finRequestLine(
      symbol,
      latest,
      coverage.present.map((item) => item.periodEnd),
    ),
    t`数据集 cn.financials ${JSON.stringify({ symbol })}，可以引的报告期：`,
    ...periods,
    ...(notes.missing ? [t`${notes.missing}（这几期没有，别引）。`] : []),
    ...notes.extra.map((line) => t`${line}。`),
    t`facts 里每处引用写成下面两种之一（科目、报告期末日、口径、量度；或核心指标、报告期末日）：`,
    `{ "field": "revenue", "period": "${latest}", "basis": "quarter", "measure": "yoy" }`,
    `{ "metric": "grossMargin", "period": "${latest}" }`,
    t`科目：${FINANCIAL_VALUE_FIELDS.join(', ')}。`,
    t`口径 basis：${FIN_BASES.join(' / ')}（年初累计 / 单季，资产负债表科目不分）；量度 measure：${FIN_MEASURES.join(' / ')}（原值 / 同比 / 环比，环比只对单季）。`,
    t`核心指标 metric：${CORE_METRICS.join(', ')}。`,
  ].join('\n')
}
