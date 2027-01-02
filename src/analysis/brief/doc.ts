// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { z } from 'zod'
import { NEXT_DAY_COMPARES, type NextDayCompare } from '@katanaview/market/cn-next-day'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import type { Problem } from '../../i18n/problem'
import { MAX_DEFINITION_CHARS } from '../definition'
import { HEADLINE_FORMATS, HEADLINE_TONES } from '../headline'

// Agent 交的稿（规格 #1802）：对话回复里的一个 ```katana-brief 代码块，内容是一份 JSON。照 ```a2ui（#182）的做法用代码块：
// 任何 Agent 都写得出，不用改 OpenAlice 的协议。稿里只有句式、槽位与引用，没有数：数由我们按引用取、填进槽位（resolve.ts）。
// 这里只管认格式（形状对不对），不取数；引用名对不上的留给 resolve 逐句说原因。大小只设总长的上限（跟分析工具的定义同一条），
// 句数、条数不设：复盘吧的早报约 80 句（2026-11-12 读），格子滚动装得下。纯函数。

export const BRIEF_FENCE = 'katana-brief'

/** 三个模块：早报（盘前准备）、复盘总结与明日验证（盘后复盘）。 */
export const BRIEF_MODULES = ['morning', 'recap', 'nextDay'] as const
export type BriefModule = (typeof BRIEF_MODULES)[number]

/** 看板里的工具编号 → 模块（编号沿用占位时的，cn-pending.ts 的旧编号）。 */
export const BRIEF_TOOLS: Readonly<Record<string, BriefModule>> = {
  'cn-morning-brief': 'morning',
  'cn-recap': 'recap',
  'cn-next-day': 'nextDay',
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** 引用名、槽位名：字母开头的标识符。 */
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/
const DATASET_ID = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/

const citeSchema = z
  .object({
    dataset: z.string().regex(DATASET_ID),
    params: z.record(z.string(), z.unknown()).default({}),
    /** 那一行的键（数据集里 role 为 key 的字段的值）；不写是整张表（只能拿来计数）。 */
    key: z.string().min(1).optional(),
  })
  .strict()

const columnSlot = z
  .object({
    cite: z.string().regex(NAME),
    column: z.string().min(1),
    format: z.enum(HEADLINE_FORMATS).optional(),
    tone: z.enum(HEADLINE_TONES).optional(),
    digits: z.number().int().min(0).optional(),
    signed: z.boolean().optional(),
  })
  .strict()
const countSlot = z.object({ cite: z.string().regex(NAME), count: z.literal(true) }).strict()
/** 明日验证的句子里写阈值用：值是这一条的阈值（Agent 给的数，或写稿时那一天的某个数）。 */
const thresholdSlot = z
  .object({
    threshold: z.literal(true),
    format: z.enum(HEADLINE_FORMATS).optional(),
    digits: z.number().int().min(0).optional(),
  })
  .strict()

const sentenceSchema = z
  .object({
    text: z.string().min(1),
    slots: z.record(z.string().regex(NAME), z.union([columnSlot, countSlot])).default({}),
    cites: z.array(z.string().regex(NAME)).default([]),
  })
  .strict()

export type Compare = NextDayCompare

const checkSchema = z
  .object({
    text: z.string().min(1),
    slots: z.record(z.string().regex(NAME), z.union([columnSlot, countSlot, thresholdSlot])).default({}),
    subject: z
      .object({
        dataset: z.string().regex(DATASET_ID),
        /** 除交易日以外还要的参数（板块的 type：concept / industry）；交易日由判的时候填目标日。 */
        params: z.record(z.string().regex(NAME), z.union([z.string(), z.number()])).optional(),
        key: z.string().min(1).optional(),
        column: z.string().min(1).optional(),
        exists: z.boolean().optional(),
      })
      .strict(),
    op: z.enum(NEXT_DAY_COMPARES).optional(),
    value: z
      .union([z.number().finite(), z.object({ cite: z.string().regex(NAME), column: z.string().min(1) }).strict()])
      .optional(),
    basis: z.array(z.string().regex(NAME)).default([]),
  })
  .strict()

const sectionSchema = z.object({ title: z.string().min(1), sentences: z.array(sentenceSchema) }).strict()

const docSchema = z
  .object({
    module: z.enum(BRIEF_MODULES),
    tradeDate: z.string().regex(DATE),
    sections: z.array(sectionSchema).default([]),
    checks: z.array(checkSchema).default([]),
    cites: z.record(z.string().regex(NAME), citeSchema).default({}),
    /** 请求里写的「特别关注」，Agent 可以照抄回来（#3014）；收稿时请求时记下的优先，长度由 focus.ts 截。 */
    focus: z.string().optional(),
  })
  .strict()

/**
 * 区间总结（#2189 第 6 节）：K 线上日期范围工具的「区间事件」栏里，用户点「让 Agent 总结」，Agent 交的一份稿。句式规则同看板的稿，
 * 但不进稿件库、不落看板、不存：只显示在那一栏里给人看和复制（不变量「Agent 输出是带来源的建议」）。tradeDate 写区间的最后一天。
 * 没有 checks：区间总结不判对错。
 */
export const RANGE_MODULE = 'range'
const rangeDocSchema = z
  .object({
    module: z.literal(RANGE_MODULE),
    tradeDate: z.string().regex(DATE),
    sections: z.array(sectionSchema).min(1),
    cites: z.record(z.string().regex(NAME), citeSchema).default({}),
  })
  .strict()

export type CiteSpec = z.infer<typeof citeSchema>
export type ColumnSlot = z.infer<typeof columnSlot>
export type CountSlot = z.infer<typeof countSlot>
export type ThresholdSlot = z.infer<typeof thresholdSlot>
export type Slot = ColumnSlot | CountSlot | ThresholdSlot
export type CheckSpec = z.infer<typeof checkSchema>
export type BriefDoc = z.infer<typeof docSchema>

export type RangeDoc = z.infer<typeof rangeDocSchema>
/** 收稿只用这几项：看板的稿与区间总结共用同一条取数与逐句判的路（resolve.ts）。 */
export type Resolvable = Pick<BriefDoc, 'tradeDate' | 'sections' | 'cites'> & { checks?: BriefDoc['checks'] }

export type DocCheck = { ok: true; doc: BriefDoc } | { ok: false; problems: Problem[] }
export type RangeCheck = { ok: true; doc: RangeDoc } | { ok: false; problems: Problem[] }

/** 代码块里的 JSON 写的是哪个模块（认不出是 null）：对话卡按它分给看板的稿或区间总结。 */
export function moduleOfSource(source: string): string | null {
  try {
    const value: unknown = JSON.parse(source)
    const name = typeof value === 'object' && value !== null ? (value as { module?: unknown }).module : null
    return typeof name === 'string' ? name : null
  } catch {
    return null
  }
}

/** 认一份区间总结：JSON 与形状；引用能不能引由 resolve.ts 的区间规则逐句判。 */
export function parseRangeBrief(source: string): RangeCheck {
  if (source.length > MAX_DEFINITION_CHARS)
    return { ok: false, problems: [msg`稿太大（超过 ${MAX_DEFINITION_CHARS} 个字符）`] }
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    return { ok: false, problems: [msg`不是合法的 JSON`] }
  }
  const parsed = rangeDocSchema.safeParse(value)
  if (parsed.success) return { ok: true, doc: parsed.data }
  return {
    ok: false,
    problems: parsed.error.issues.slice(0, 5).map((issue): Problem => {
      const path = issue.path.join('.') || '(root)'
      return msg`格式不对：${path}`
    }),
  }
}

/** 认一个代码块：JSON、形状、模块与内容配不配（早报与复盘要有节，明日验证要有条件）。引用名对不上的不在这里拦，留给 resolve 逐句说原因。 */
export function parseBrief(source: string): DocCheck {
  if (source.length > MAX_DEFINITION_CHARS)
    return { ok: false, problems: [msg`稿太大（超过 ${MAX_DEFINITION_CHARS} 个字符）`] }
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    return { ok: false, problems: [msg`不是合法的 JSON`] }
  }
  const parsed = docSchema.safeParse(value)
  if (!parsed.success) {
    const problems = parsed.error.issues.slice(0, 5).map((issue): Problem => {
      const path = issue.path.join('.') || '(root)'
      return msg`格式不对：${path}`
    })
    return { ok: false, problems }
  }
  const doc = parsed.data
  if (doc.module === 'nextDay' && doc.checks.length === 0) return { ok: false, problems: [msg`明日验证没有条件`] }
  if (doc.module !== 'nextDay' && doc.sections.length === 0) return { ok: false, problems: [msg`稿里没有一节`] }
  return { ok: true, doc }
}

/** 句式里的占位：{名字}。 */
export const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g

/**
 * 句式（占位以外的字）里有没有数字：阿拉伯数字、全角数字、百分号。数只能经槽位由我们填（规格 #1802 已定第 2 条）。
 * 汉字数字（「三连板」）查不出，是已知的漏洞，写进 llms.txt 的规矩。
 */
export const hasLiteralNumber = (text: string): boolean => /[0-9０-９%％]/.test(text.replace(PLACEHOLDER, ''))

/** 句式里用到的占位名（去重，按出现的先后）。 */
export const placeholdersOf = (text: string): string[] => [
  ...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1])),
]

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
