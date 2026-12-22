// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { detectTradeAdvice } from '@katanaview/market/cn-trade-advice'
import {
  cnSecurityOf,
  finFact,
  periodCoverage,
  riskWarningOf,
  type FinCoverage,
  type FinFact,
  type FinFactRef,
} from '@katanaview/market/cn-fin-analysis'
import { asOf, beijingDate, reportsOf, singleQuarter } from '@katanaview/market/cn-financials'
import type { Board } from '@katanaview/market/rules'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import type { Problem } from '../../i18n/problem'
import { hasLiteralNumber, PLACEHOLDER, placeholdersOf } from '../brief/doc'
import type { BriefLookup } from '../brief/resolve'
import { hasUrl } from '../definition'
import { FIN_BLOCKS, type FinBlock, type FinDoc, type FinDocSentence, type FinSlot } from './doc'

// 收财务分析稿（#3009）：平台自己取 cn.financials（这只票，按取表时刻那天的公告日对齐，同「财务分析」件），按稿里的引用逐个算数、冻结进稿里，逐句判。
// - 一句不显示的情形同早报（resolve.ts 的 sentenceProblems）：没有引用、引用没定义、句式里手写了数字、有网址、占位没定义；原因进 hidden。
// - 引的数取不到（这期看不到、缺上一期、基数 ≤ 0、上游没给）：这句不编、不显示，进「数据缺口」（gaps），写明缺的是哪一期的什么、为什么。
// - 像买卖指令的措辞（TSP H08、#2793）照早报：不改写、不隐藏，数个数，画的时候标出来。
// 冻结的是算好的数与它用到的各期（报告期、公告日、更正版）：之后显示、复制、对比都用这一份，不再取（决策记录 0043 的「点开看到的是 Agent 当时看到的」）。

export const FIN_DATASET = 'cn.financials'

/** 冻结的一处引用：引用本身 + 算出的数（值、原因、口径、用到的各期）。 */
export type FrozenFact = FinFact & { ref: FinFactRef }

export type FinSentence = { id: string; text: string; slots: Record<string, FinSlot>; facts: string[] }
export type FinHidden = { block: FinBlock; text: string; reasons: Problem[] }
/** 数据缺口里的一句：哪一块、原句、引了哪几个取不到的数。 */
export type FinGap = { block: FinBlock; text: string; facts: string[] }

/** 取数那一次的情况：表的时点、来源，按哪天对齐。 */
export type FinTableInfo = {
  asOf: number
  provider: string
  official: boolean
  fallback: string | null
  /** 按公告日对齐的那一天（北京时间）：只用这天之前公告的报告。 */
  date: string
}

export type FinResolved = {
  symbol: string
  board: Board | null
  /** 简称（请 Agent 写时界面给的；从对话里直接收的没有）。 */
  name: string | null
  risk: 'st' | 'delist_risk' | null
  /** 平台按引用取数时看到的最新一期（归档按它）；Agent 稿里写的是 written。 */
  latestPeriod: string | null
  written: string
  table: FinTableInfo
  coverage: FinCoverage
  facts: Record<string, FrozenFact>
  blocks: Record<FinBlock, FinSentence[]>
  gaps: FinGap[]
  hidden: FinHidden[]
  /** 像买卖指令的措辞有几处（显示与没显示的句子都算）。 */
  advice: number
}

export type FinResolveResult = { ok: true; resolved: FinResolved } | { ok: false; problems: Problem[] }

let sequence = 0
const sentenceId = (): string => `f${Date.now().toString(36)}${(sequence++).toString(36)}`

/** 一句（句式）里的槽位换成一个占位字再查买卖指令：数不会凑成词。 */
const plain = (text: string) => text.replace(PLACEHOLDER, '\uFFFC')

/** 一句引了哪些数：槽位里的加 facts 里的（去重，按先后）。 */
export const factsOf = (sentence: Pick<FinDocSentence, 'slots' | 'facts'>): string[] => [
  ...new Set([...Object.values(sentence.slots).map((slot) => slot.fact), ...sentence.facts]),
]

function sentenceProblems(sentence: FinDocSentence, facts: Readonly<Record<string, FrozenFact>>): Problem[] {
  const problems: Problem[] = []
  if (!sentence.text.trim()) problems.push(msg`句子是空的`)
  if (hasLiteralNumber(sentence.text)) problems.push(msg`句式里写了数字：数要经槽位，由平台填`)
  if (hasUrl(sentence.text)) problems.push(msg`句式里有网址：稿里不放链接`)
  for (const name of placeholdersOf(sentence.text)) if (!sentence.slots[name]) problems.push(msg`占位 ${name} 没有定义`)
  const names = factsOf(sentence)
  if (names.length === 0) problems.push(msg`没有引用`)
  for (const name of names) {
    const fact = facts[name]
    if (!fact) problems.push(msg`引用 ${name} 没有定义`)
    else if (fact.reason === 'unknownField') {
      const field = 'field' in fact.ref ? fact.ref.field : ''
      problems.push(msg`cn.financials 没有科目 ${field}`)
    }
  }
  return problems
}

/** 这句引的数里取不到的（槽位里的数为空，或引的那一期看不到）：有就进数据缺口。 */
function gapFacts(sentence: FinDocSentence, facts: Readonly<Record<string, FrozenFact>>): string[] {
  const used = new Set(placeholdersOf(sentence.text).map((name) => sentence.slots[name]?.fact))
  return factsOf(sentence).filter((name) => {
    const fact = facts[name]
    return fact && (fact.reason === 'noPeriod' || (used.has(name) && fact.value === null))
  })
}

/**
 * 按稿取数、逐句判。table 是平台取到的这只票的 cn.financials（取不到由调用方报）；name 是界面给的简称（判风险警示）。
 * 按表的时点那天对齐（同「财务分析」件的 pitDate），所以回放、拨时钟时也只用当时已公告的。
 */
export function resolveFinBrief(
  doc: FinDoc,
  table: DatasetTable,
  info: Omit<FinTableInfo, 'asOf' | 'date'>,
  name: string | null,
): FinResolved {
  const date = beijingDate(table.asOf)
  const cumulative = asOf(reportsOf(table.rows).reports, date)
  const book = { cumulative, quarter: singleQuarter(cumulative) }
  const facts: Record<string, FrozenFact> = Object.fromEntries(
    Object.entries(doc.facts).map(([key, ref]) => [key, { ...finFact(book, ref), ref }]),
  )
  const hidden: FinHidden[] = []
  const gaps: FinGap[] = []
  let advice = 0
  const blocks = Object.fromEntries(
    FIN_BLOCKS.map((block) => [
      block,
      doc[block].flatMap((sentence): FinSentence[] => {
        advice += detectTradeAdvice(plain(sentence.text)).length
        const reasons = sentenceProblems(sentence, facts)
        if (reasons.length > 0) {
          hidden.push({ block, text: sentence.text, reasons })
          return []
        }
        const missing = gapFacts(sentence, facts)
        if (missing.length > 0) {
          gaps.push({ block, text: sentence.text, facts: missing })
          return []
        }
        return [{ id: sentenceId(), text: sentence.text, slots: sentence.slots, facts: factsOf(sentence) }]
      }),
    ]),
  ) as Record<FinBlock, FinSentence[]>
  const coverage = periodCoverage(cumulative, date)
  return {
    symbol: doc.symbol,
    board: cnSecurityOf(doc.symbol)?.board ?? null,
    name,
    risk: riskWarningOf(name),
    latestPeriod: coverage.latest?.periodEnd ?? null,
    written: doc.latestPeriod,
    table: { ...info, asOf: table.asOf, date },
    coverage,
    facts,
    blocks,
    gaps,
    hidden,
    advice,
  }
}

/** 取这只票的表再收稿：没有连接提供 cn.financials、取失败都写原因，不收。 */
export async function fetchAndResolve(
  doc: FinDoc,
  lookup: BriefLookup,
  name: string | null,
  signal: AbortSignal = new AbortController().signal,
): Promise<FinResolveResult> {
  const provider = lookup(FIN_DATASET)
  if (!provider) return { ok: false, problems: [msg`没有连接提供数据集 ${FIN_DATASET}`] }
  let table: DatasetTable
  try {
    table = await provider.query({ symbol: doc.symbol }, signal)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, problems: [msg`取 ${FIN_DATASET} 失败：${reason}`] }
  }
  const info = {
    provider: table.source.provider,
    official: !table.source.fallback && provider.spec.origin.official,
    fallback: table.source.fallback ? table.source.difference : null,
  }
  return { ok: true, resolved: resolveFinBrief(doc, table, info, name) }
}
