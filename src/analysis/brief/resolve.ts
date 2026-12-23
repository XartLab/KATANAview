// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { DatasetCell, DatasetRow, DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { datasetTrust } from '../../connections/agent/agent-trust'
import type { Problem } from '../../i18n/problem'
import { hasUrl } from '../definition'
import {
  hasLiteralNumber,
  placeholdersOf,
  type CheckSpec,
  type CiteSpec,
  type Compare,
  type Resolvable,
  type Slot,
} from './doc'
import { JUDGEABLE, nextTradingDay, subjectParamsProblem } from './judge'

// 收稿（规格 #1802）：按稿里的引用取数、冻结被引的那几行，逐句判能不能显示。
// - 每处引用由我们自己取（同一个数据集 + 参数只取一次），取到的表只留被引的那一行（或整表的行数），连同时点与来源冻结进稿里：
//   之后显示、点角标看到的都是写稿时那一份（决策记录 0043「用户点开看到的是 Agent 当时看到的」；服务的快照还没做，先存在稿里）。
// - 一句话不显示的情形：没有引用、引用解析不到、句式里手写了数字、有网址、占位没定义。原因写进 hidden，给审稿的人看。
// - 明日验证的条件另判：只收能事后核的数据集（judge.ts 的 JUDGEABLE），阈值是数或写稿那天的某个数。
// 取数从外面传进来（lookup），单测不用起服务。

/** 冻结的一处引用：被引的那一行（key 给了时）或整表的行数，加上取数的参数、时点与来源。 */
export type FrozenCite = {
  dataset: string
  /** 数据源报的名字（界面上按编号翻，见 connections/dataset-names.ts）。 */
  name: string
  params: Record<string, unknown>
  key: string | null
  row: DatasetRow | null
  count: number
  asOf: number
  availableAt: number
  provider: string
  official: boolean
  /** 用的是备用来源时，口径差在哪。 */
  fallback: string | null
  /** 第三方写的文字（新闻、涨停原因、题材），connections/agent-trust.ts 判的。 */
  external: boolean
  fields: string[]
  /** 单位是 % 的字段（3.66 是 3.66%）：存的是数据源的原值；按百分比格式写时换成小数，跟分析组件的约定一致（functions.ts 的 ratioRow）。 */
  percent: string[]
}

/** 存下来的一句：句式、槽位、引用名；数不存，显示时从冻结的引用里取。 */
export type StoredSentence = { id: string; text: string; slots: Record<string, Slot>; cites: string[]; edited?: true }
export type HiddenSentence = { text: string; reasons: Problem[] }
export type StoredSection = { title: string; sentences: StoredSentence[] }

export type StoredCheck = {
  text: string
  slots: Record<string, Slot>
  cites: string[]
  subject: CheckSpec['subject']
  op: Compare | null
  threshold: number | null
  /** 阈值取自写稿那天的哪一处引用（相对的判断）；人改过阈值就清掉。 */
  thresholdFrom: string | null
  /** 比的那一列单位是 %：阈值与实际值都是数据源的原值（50 是 50%），写成百分比时换成小数。 */
  percent: boolean
  /** 比的那一列的单位（CNY 是金额，按万 / 亿写；没有单位不写）。#2755 之前存的条件没有这一项。 */
  unit?: string
}

export type ResolvedBrief = {
  cites: Record<string, FrozenCite>
  sections: StoredSection[]
  hidden: HiddenSentence[]
  checks: StoredCheck[]
  /** 目标交易日（有条件时）：写稿那天的下一个交易日。 */
  target: string | null
}

export type BriefLookup = (dataset: string) => {
  spec: DatasetSpec
  query: (params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>
} | null

type Failed = { problem: Problem }

/** 收稿时多加的一条引用规则（区间总结用）：返回原因就是这处引用不让引，不去取数。 */
export type CiteRule = (spec: CiteSpec) => Problem | null

/** 区间总结的查询：事件栏列表的查询参数原样，和这次列表里每一条的键。 */
export type RangeQuery = { params: Readonly<Record<string, unknown>>; keys: ReadonlySet<string> }

const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  )

/**
 * 区间总结只能引事件栏列表里的某一条新闻（#2189 第 6 节）：数据集是 news.feed、参数跟栏里的查询一样、键在这次列表里。
 * 引整张表（不写 key）不行：整张表只给行数，而列表只取了第一页，行数会比栏头写的少。
 */
export const rangeCiteRule =
  (query: RangeQuery): CiteRule =>
  (spec) => {
    if (spec.dataset !== 'news.feed' || stable(spec.params) !== stable(query.params)) return msg`引用了区间外的条目`
    if (spec.key === undefined) return msg`区间总结只能引某一条新闻，不能引整张表`
    return query.keys.has(spec.key) ? null : msg`引用了区间外的条目`
  }

const keyFieldOf = (spec: DatasetSpec): string | null => spec.fields.find((field) => field.role === 'key')?.name ?? null

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function freeze(cite: CiteSpec, lookup: BriefLookup, tables: Map<string, Promise<DatasetTable>>) {
  const provider = lookup(cite.dataset)
  if (!provider) return { problem: msg`没有连接提供数据集 ${cite.dataset}` } satisfies Failed
  const keyField = keyFieldOf(provider.spec)
  if (cite.key !== undefined && keyField === null)
    return { problem: msg`数据集 ${cite.dataset} 没有键字段，引不了某一行` } satisfies Failed
  const id = `${cite.dataset}:${JSON.stringify(cite.params)}`
  let pending = tables.get(id)
  if (!pending) {
    pending = provider.query(cite.params, new AbortController().signal)
    tables.set(id, pending)
  }
  let table: DatasetTable
  try {
    table = await pending
  } catch (error) {
    const reason = reasonOf(error)
    return { problem: msg`取 ${cite.dataset} 失败：${reason}` } satisfies Failed
  }
  const row =
    cite.key === undefined || keyField === null
      ? null
      : (table.rows.find((item) => item[keyField] !== null && String(item[keyField]) === cite.key) ?? null)
  if (cite.key !== undefined && row === null) {
    const key = cite.key
    return { problem: msg`${cite.dataset} 里没有 ${key} 这一行` } satisfies Failed
  }
  const frozen: FrozenCite = {
    dataset: cite.dataset,
    name: provider.spec.name,
    params: cite.params,
    key: cite.key ?? null,
    row,
    count: table.rows.length,
    asOf: table.asOf,
    availableAt: table.availableAt,
    provider: table.source.provider,
    official: !table.source.fallback && provider.spec.origin.official,
    fallback: table.source.fallback ? table.source.difference : null,
    external: datasetTrust(cite.dataset, provider.spec.fields) === 'external',
    fields: provider.spec.fields.map((field) => field.label),
    percent: provider.spec.fields.filter((field) => field.unit === '%').map((field) => field.name),
  }
  return frozen
}

const isFailed = (value: FrozenCite | Failed): value is Failed => 'problem' in value

/** 一个槽位现在的值；取不到是 Problem。threshold 由调用方给。 */
export function slotValue(
  slot: Slot,
  cites: Readonly<Record<string, FrozenCite>>,
  threshold: number | null = null,
): DatasetCell | Problem {
  if ('threshold' in slot) return threshold ?? msg`这一条没有阈值`
  const cite = cites[slot.cite]
  if (!cite) return msg`引用 ${slot.cite} 没有取到`
  if ('count' in slot) return cite.count
  if (!cite.row) return msg`引用 ${slot.cite} 是整张表，槽位要引一行`
  if (!Object.hasOwn(cite.row, slot.column)) {
    const column = slot.column
    return msg`那一行没有字段 ${column}`
  }
  return cite.row[slot.column]
}

const isProblem = (value: unknown): value is Problem =>
  typeof value === 'object' && value !== null && typeof (value as Problem).id === 'string'

/** 一句（或一条条件的那句）引了哪些：显式的引用加槽位里的引用；阈值槽位不算来源。 */
export const citesOf = (slots: Readonly<Record<string, Slot>>, explicit: readonly string[]): string[] => [
  ...new Set([...explicit, ...Object.values(slots).flatMap((slot) => ('cite' in slot ? [slot.cite] : []))]),
]

/**
 * 一句为什么不能显示（空数组是能显示）。收稿与人改句子都用它：人改过的句子同样守「数只经槽位」。
 * cites 是冻结成功的引用；failed 是取不到的引用和原因（收稿时有，人改时没有新的引用，传空）。
 */
export function sentenceProblems(
  text: string,
  slots: Readonly<Record<string, Slot>>,
  explicit: readonly string[],
  cites: Readonly<Record<string, FrozenCite>>,
  failed: Readonly<Record<string, Problem>> = {},
  threshold: number | null = null,
): Problem[] {
  const problems: Problem[] = []
  if (!text.trim()) problems.push(msg`句子是空的`)
  if (hasLiteralNumber(text)) problems.push(msg`句式里写了数字：数要经槽位，由平台填`)
  if (hasUrl(text)) problems.push(msg`句式里有网址：稿里不放链接`)
  for (const name of placeholdersOf(text)) if (!slots[name]) problems.push(msg`占位 ${name} 没有定义`)
  const names = citesOf(slots, explicit)
  if (names.length === 0) problems.push(msg`没有引用`)
  for (const name of names) {
    if (failed[name]) problems.push(failed[name])
    else if (!cites[name]) problems.push(msg`引用 ${name} 没有定义`)
  }
  for (const name of placeholdersOf(text)) {
    const slot = slots[name]
    if (!slot) continue
    if ('cite' in slot && !cites[slot.cite]) continue
    const value = slotValue(slot, cites, threshold)
    if (isProblem(value)) problems.push(value)
  }
  return problems
}

let sequence = 0
/** 句子的编号：同一页面里不重复（改句、删句按它认）。 */
export const sentenceId = (): string => `s${Date.now().toString(36)}${(sequence++).toString(36)}`

function resolveCheck(
  spec: CheckSpec,
  lookup: BriefLookup,
  cites: Readonly<Record<string, FrozenCite>>,
  failed: Readonly<Record<string, Problem>>,
): { check: StoredCheck } | { problems: Problem[] } {
  const problems: Problem[] = []
  const { subject } = spec
  const provider = lookup(subject.dataset)
  if (!JUDGEABLE.has(subject.dataset))
    problems.push(msg`数据集 ${subject.dataset} 不能事后核：它没有按交易日存档，第二天取不回那天的数`)
  else if (!provider) problems.push(msg`没有连接提供数据集 ${subject.dataset}`)
  const missing = subjectParamsProblem(subject)
  if (missing) problems.push(missing)
  const exists = subject.exists !== undefined
  if (exists && subject.column !== undefined) problems.push(msg`条件只能二选一：比某一列，或看那一行在不在`)
  if (!exists && subject.column === undefined) problems.push(msg`条件要写比哪一列，或写 exists`)
  if (exists && subject.key === undefined) problems.push(msg`看那一行在不在，要写 key`)
  if (
    provider &&
    subject.column !== undefined &&
    !provider.spec.fields.some((field) => field.name === subject.column)
  ) {
    const column = subject.column
    problems.push(msg`数据集 ${subject.dataset} 没有字段 ${column}`)
  }
  let threshold: number | null = null
  let thresholdFrom: string | null = null
  if (!exists) {
    if (!spec.op) problems.push(msg`条件要写比较（>=、<=、>、<、==、!=）`)
    if (spec.value === undefined) problems.push(msg`条件要写阈值`)
    else if (typeof spec.value === 'number') threshold = spec.value
    else {
      const value = slotValue({ cite: spec.value.cite, column: spec.value.column }, cites)
      if (failed[spec.value.cite]) problems.push(failed[spec.value.cite])
      else if (typeof value === 'number') {
        threshold = value
        thresholdFrom = spec.value.cite
      } else problems.push(isProblem(value) ? value : msg`阈值引的不是数`)
    }
  }
  problems.push(...sentenceProblems(spec.text, spec.slots, spec.basis, cites, failed, threshold))
  if (problems.length > 0) return { problems }
  return {
    check: {
      text: spec.text,
      slots: spec.slots,
      cites: citesOf(spec.slots, spec.basis),
      subject,
      op: exists ? null : (spec.op ?? null),
      threshold,
      thresholdFrom,
      percent: provider?.spec.fields.find((field) => field.name === subject.column)?.unit === '%',
      ...unitOf(provider?.spec.fields.find((field) => field.name === subject.column)?.unit),
    },
  }
}

/** 列的单位进条件（%、CNY）；没有就不写这一项。 */
export const unitOf = (unit: string | undefined): { unit?: string } => (unit ? { unit } : {})

/** 收稿：取数、冻结、逐句判。取数失败不抛，写进那几句的原因。 */
export async function resolveBrief(doc: Resolvable, lookup: BriefLookup, rule?: CiteRule): Promise<ResolvedBrief> {
  const tables = new Map<string, Promise<DatasetTable>>()
  const cites: Record<string, FrozenCite> = {}
  const failed: Record<string, Problem> = {}
  await Promise.all(
    Object.entries(doc.cites).map(async ([name, spec]) => {
      const refused = rule?.(spec) ?? null
      if (refused) {
        failed[name] = refused
        return
      }
      const result = await freeze(spec, lookup, tables)
      if (isFailed(result)) failed[name] = result.problem
      else cites[name] = result
    }),
  )
  const hidden: HiddenSentence[] = []
  const sections = doc.sections
    .map((section): StoredSection => ({
      title: section.title,
      sentences: section.sentences.flatMap((sentence): StoredSentence[] => {
        const reasons = sentenceProblems(sentence.text, sentence.slots, sentence.cites, cites, failed)
        if (reasons.length > 0) {
          hidden.push({ text: sentence.text, reasons })
          return []
        }
        return [
          {
            id: sentenceId(),
            text: sentence.text,
            slots: sentence.slots,
            cites: citesOf(sentence.slots, sentence.cites),
          },
        ]
      }),
    }))
    .filter((section) => section.sentences.length > 0)
  const checks = (doc.checks ?? []).flatMap((spec): StoredCheck[] => {
    const result = resolveCheck(spec, lookup, cites, failed)
    if ('problems' in result) {
      hidden.push({ text: spec.text, reasons: result.problems })
      return []
    }
    return [result.check]
  })
  return {
    cites,
    sections,
    hidden,
    checks,
    target: checks.length > 0 ? nextTradingDay(doc.tradeDate) : null,
  }
}

/** 只留这些引用名的冻结引用（一条条件各存一份自己用到的）。 */
export const pickCites = (
  cites: Readonly<Record<string, FrozenCite>>,
  names: readonly string[],
): Record<string, FrozenCite> => Object.fromEntries(names.flatMap((name) => (cites[name] ? [[name, cites[name]]] : [])))
