// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { FinCoverage } from '@katanaview/market/cn-fin-analysis'
import { reportTypeOf } from '@katanaview/market/cn-financials'
import { periodName } from '../financials-model'
import { formatDateTime } from '../../time/format'
import { factReasonText, factShortName, periodLabel } from './display'
import type { FinGap, FinResolved } from './resolve'

// 平台写的几段（#3009）：口径说明、风险警示、数据缺口、生成前的覆盖说明。不让模型说口径、不让模型编缺的数：
// 这几段按平台取到的表与引用写，Agent 改不了。纯函数（文案按当前语言）。

/** 报告期末日 → 「2026 三季报」。 */
export const periodOf = (periodEnd: string): string => {
  const reportType = reportTypeOf(periodEnd)
  return reportType ? periodName({ periodEnd, reportType }) : periodEnd
}

/** 清单按当前语言的分隔符连起来。 */
export const listText = (items: readonly string[]): string => items.join(t({ message: '、', context: '清单分隔符' }))

/** 风险警示（平台按简称判，写在「风险」一块最前面）。 */
export function riskNote(risk: FinResolved['risk']): string | null {
  if (risk === 'delist_risk') return t`简称带 *ST：退市风险警示，财务指标触及退市条件的风险要单独核对公告。`
  if (risk === 'st') return t`简称带 ST：其他风险警示，涨跌幅限制与交易规则跟普通股票不同。`
  return null
}

/** 口径说明（第四块）：对齐到哪天、来源、引用里用到的口径各一句，引到哪些报告期。 */
export function basisNotes(resolved: FinResolved): string[] {
  const facts = Object.values(resolved.facts)
  const used = facts.filter((fact) => fact.value !== null)
  const notes = [
    t`按公告日对齐：只用 ${resolved.table.date} 之前公告的报告（公告多在盘后，次日才算数）。`,
    t`数据集 cn.financials，来源 ${resolved.table.provider}，取数于 ${formatDateTime(resolved.table.asOf)}。`,
  ]
  if (resolved.table.fallback) notes.push(t`用的是备用来源，口径差：${resolved.table.fallback}`)
  if (used.some((fact) => fact.basis === 'quarter'))
    notes.push(t`单季 = 本期累计 − 同年上一期累计；一季报就是单季，上一期缺了就不算。`)
  if (used.some((fact) => 'measure' in fact.ref && fact.ref.measure === 'yoy') || used.some((fact) => fact.change))
    notes.push(t`同比跟去年同一报告期、同一口径比（累计比累计、单季比单季）；去年同期 ≤ 0 不算。`)
  if (used.some((fact) => 'measure' in fact.ref && fact.ref.measure === 'qoq'))
    notes.push(t`环比是单季比上一季单季（一季报比去年四季度）；资产负债表科目是期末比上一季末；基数 ≤ 0 不算。`)
  if (used.some((fact) => 'metric' in fact.ref))
    notes.push(t`核心指标按年初累计算，不年化（一季报的 ROE 约是全年的四分之一）。`)
  const periods = [...new Set(used.flatMap((fact) => fact.sources.map((source) => source.periodEnd)))].sort().reverse()
  if (periods.length > 0) notes.push(t`引到的报告期：${listText(periods.map(periodOf))}。`)
  if (resolved.board === 'bse') notes.push(t`北交所股票：代码段 920、4、8 开头的都按北交所认。`)
  if (resolved.latestPeriod && resolved.written !== resolved.latestPeriod) {
    const written = periodOf(resolved.written)
    const latest = periodOf(resolved.latestPeriod)
    notes.push(t`Agent 写稿时以为最新一期是 ${written}，平台取数时看到的是 ${latest}，归档按后者。`)
  }
  return notes
}

/** 生成前的覆盖说明：有哪几期、缺哪几期、更早的有没有、应披露的到了没有。 */
export function coverageNotes(coverage: FinCoverage): { present: string; missing: string | null; extra: string[] } {
  if (!coverage.latest) return { present: t`还没有已公布的报告`, missing: null, extra: [] }
  // 窗口里的期从新到旧写成一段「从 … 到 …」，不一期期列（八期列出来要折两行）；缺的另起一句点名。
  const window = coverage.present.length + coverage.missing.length
  const newest = periodOf(coverage.latest.periodEnd)
  const oldest = periodOf(coverage.present.at(-1)!.periodEnd)
  const present =
    window === 1
      ? t`只看得到 ${newest}这一期`
      : coverage.missing.length === 0
        ? t`看得到 ${coverage.total} 期；最近 ${window} 期齐全（${oldest} 到 ${newest}）`
        : t`看得到 ${coverage.total} 期；最近 ${window} 期里有 ${coverage.present.length} 期（${oldest} 到 ${newest}）`
  const missing = coverage.missing.length > 0 ? t`缺 ${listText(coverage.missing.map(periodOf))}` : null
  const extra: string[] = []
  if (coverage.before > 0) extra.push(t`再往前 ${coverage.before} 期没有（新上市，或数据源只给到这里）`)
  if (coverage.stale && coverage.due) {
    const due = periodOf(coverage.due)
    extra.push(t`${due}的法定披露期已过，数据源还没有这一期`)
  }
  return { present, missing, extra }
}

/** 数据缺口里的一句：原句 + 缺的是哪一期的什么、为什么。 */
export function gapText(gap: FinGap, resolved: Pick<FinResolved, 'facts'>): string[] {
  // 同一个原因的几个数并成一句（「2026 中报 · 单季：营业总收入、营业总收入 同比：缺 2026 一季报 的累计数」），不一条条重复同一个原因。
  const groups = new Map<string, string[]>()
  for (const name of gap.facts) {
    const fact = resolved.facts[name]
    if (!fact) continue
    const reason = factReasonText(fact.reason, fact)
    const head = fact.sources[0] ? periodLabel(fact) : periodOf(fact.ref.period)
    const key = `${head}\u0000${reason}`
    groups.set(key, [...(groups.get(key) ?? []), factShortName(fact)])
  }
  return [...groups].map(([key, names]) => {
    const [head, reason] = key.split('\u0000')
    const what = listText([...new Set(names)])
    return t`${head} · ${what}：${reason}`
  })
}
