// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { previousQuarterEnd, type FinFactReason, type FinFactSource } from '@katanaview/market/cn-fin-analysis'
import { lastYearPeriodEnd, previousPeriodEnd, reportTypeOf } from '@katanaview/market/cn-financials'
import { unavailable } from '../format'
import { headlineSegments, type HeadlineSegment } from '../headline'
import { METRIC_CARDS, periodName, STATEMENTS } from '../financials-model'
import { PLACEHOLDER } from '../brief/doc'
import type { FinSentence, FrozenFact } from './resolve'

// 财务分析稿怎么画、怎么写成字（#3009）：一句 = 句式里的字 + 平台按引用填的数；每个数带口径（累计 / 单季 / 期末）与报告期。纯函数。
// 数的写法：金额与股数写万 / 亿（同早报的 cnAmount），比率与同比、环比写百分数，每股两位，倍数两位；同比、环比按正负上色（红涨绿跌，跟设置走）。

const FIELD_LABELS = (): Map<string, string> =>
  new Map([
    ...Object.values(STATEMENTS).flatMap((lines) => lines.map((line) => [line.field, line.label()] as const)),
    ['roe', t`净资产收益率`],
  ])

/** 科目或核心指标的名字（悬停、脚注、复制用）。 */
export function factName(fact: FrozenFact): string {
  if ('metric' in fact.ref) {
    const id = fact.ref.metric
    return METRIC_CARDS.find((card) => card.id === id)?.label() ?? id
  }
  return FIELD_LABELS().get(fact.ref.field) ?? fact.ref.field
}

/** 口径的叫法。 */
export const basisName = (basis: FrozenFact['basis']): string =>
  basis === 'quarter' ? t`单季` : basis === 'point' ? t`期末` : t`累计`

/** 量度的叫法（原值不写）。 */
const measureName = (fact: FrozenFact): string | null => {
  const measure = 'measure' in fact.ref ? fact.ref.measure : undefined
  return measure === 'yoy' ? t`同比` : measure === 'qoq' ? t`环比` : null
}

/** 「营业总收入 同比」：科目（或指标）加量度。 */
export function factShortName(fact: FrozenFact): string {
  const measure = measureName(fact)
  return measure ? `${factName(fact)} ${measure}` : factName(fact)
}

/** 「2026 三季报 · 单季 · 营业总收入 同比」：句后的报告期标签与脚注都用它。 */
export function factLabel(fact: FrozenFact): string {
  const head = fact.sources[0] ? periodName(fact.sources[0]) : fact.ref.period
  const measure = measureName(fact)
  return [head, basisName(fact.basis), measure ? `${factName(fact)} ${measure}` : factName(fact)].join(' · ')
}

/** 用到的一期：「报告期 2026-09-30 · 公告 2026-10-27（更正版）」。 */
export const sourceText = (source: FinFactSource): string =>
  source.revised
    ? t`报告期 ${source.periodEnd} · 公告 ${source.announceDate}（更正版）`
    : t`报告期 ${source.periodEnd} · 公告 ${source.announceDate}`

/** 同比、环比的基期：去年同一报告期、上一季。 */
function basePeriodOf(fact: FrozenFact): string | null {
  const measure = 'measure' in fact.ref ? fact.ref.measure : undefined
  if ('metric' in fact.ref) return fact.change ? lastYearPeriodEnd(fact.ref.period) : null
  return measure === 'yoy'
    ? lastYearPeriodEnd(fact.ref.period)
    : measure === 'qoq'
      ? previousQuarterEnd(fact.ref.period)
      : null
}

const periodText = (periodEnd: string): string => {
  const reportType = reportTypeOf(periodEnd)
  return reportType ? periodName({ periodEnd, reportType }) : periodEnd
}

/** 取不到的原因：缺的是哪一期就点名哪一期（同比缺去年同期、环比缺上一季、单季缺同年上一期）。 */
export function factReasonText(reason: FinFactReason | undefined, fact?: FrozenFact): string {
  const period = fact ? periodText(fact.ref.period) : ''
  switch (reason) {
    case 'noPeriod':
      return t`${period}这一期看不到（没公告或数据源没给）`
    case 'missingPrevious': {
      const previous = fact ? previousPeriodEnd(fact.ref.period) : null
      return previous ? t`缺 ${periodText(previous)}的累计数，单季算不出` : t`缺同年上一期的累计数，单季算不出`
    }
    case 'negativeBase':
      return t`基数为负，不算`
    case 'zeroBase':
      return t`基数为零，不算`
    case 'unknownField':
      return t`不认识的科目`
    default: {
      // 同比、环比只拿到本期（sources 只有一期）：缺的是基期，不是上游没给。
      const base = fact && fact.sources.length === 1 ? basePeriodOf(fact) : null
      return base ? t`缺 ${periodText(base)}，比不了` : t`上游没给`
    }
  }
}

/** 一个数怎么写进句子：格式、位数、正负号、颜色。 */
function part(fact: FrozenFact, digits: number | undefined): unknown {
  if (fact.value === null) return { value: unavailable(factReasonText(fact.reason, fact)), format: 'text' }
  if (fact.change) return { value: fact.value, format: 'percent', tone: 'auto', digits: digits ?? 2, signed: true }
  if (fact.kind === 'ratio') return { value: fact.value, format: 'percent', digits: digits ?? 2, signed: false }
  if (fact.kind === 'money' || fact.kind === 'shares') return { value: fact.value, format: 'cnAmount', signed: false }
  return { value: fact.value, format: 'number', digits: digits ?? 2, signed: false }
}

/** 一句的分段：句式里的字原样，占位换成平台算的数。 */
export function finSegments(
  sentence: Pick<FinSentence, 'text' | 'slots'>,
  facts: Readonly<Record<string, FrozenFact>>,
): HeadlineSegment[] {
  const parts: unknown[] = []
  let last = 0
  for (const match of sentence.text.matchAll(PLACEHOLDER)) {
    if (match.index > last) parts.push(sentence.text.slice(last, match.index))
    last = match.index + match[0].length
    const slot = sentence.slots[match[1]]
    const fact = slot ? facts[slot.fact] : undefined
    parts.push(fact ? part(fact, slot?.digits) : match[0])
  }
  if (last < sentence.text.length) parts.push(sentence.text.slice(last))
  return headlineSegments(parts)
}

/** 一句写成纯文字（复制、对比用）。 */
export const finSentenceText = (
  sentence: Pick<FinSentence, 'text' | 'slots'>,
  facts: Readonly<Record<string, FrozenFact>>,
) =>
  finSegments(sentence, facts)
    .map((segment) => segment.text)
    .join('')

/** 句后那枚小标：报告期与口径（「2026 三季报 · 单季」），科目名句子里已经有了，不重复。 */
export const periodLabel = (fact: FrozenFact): string =>
  [fact.sources[0] ? periodName(fact.sources[0]) : fact.ref.period, basisName(fact.basis)].join(' · ')

/** 一句引的各个数的报告期标签（去重）。 */
export const sentencePeriods = (sentence: Pick<FinSentence, 'facts'>, facts: Readonly<Record<string, FrozenFact>>) => [
  ...new Set(sentence.facts.flatMap((name) => (facts[name] ? [periodLabel(facts[name])] : []))),
]

/** 一句引的各个数的全名（去重）：悬停与来源卡里写。 */
export const sentenceLabels = (sentence: Pick<FinSentence, 'facts'>, facts: Readonly<Record<string, FrozenFact>>) => [
  ...new Set(sentence.facts.flatMap((name) => (facts[name] ? [factLabel(facts[name])] : []))),
]
