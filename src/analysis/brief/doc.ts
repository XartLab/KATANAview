// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { z } from 'zod'
import type { Problem } from '../../i18n/problem'
import { MAX_DEFINITION_CHARS } from '../definition'
import { HEADLINE_FORMATS, HEADLINE_TONES } from '../headline'
import { STOCK_PARTS, stockDocProblems } from './stock'

// Agent 交的稿（规格 #1802）：对话回复里的一个 ```katana-brief 代码块，内容是一份 JSON。照 ```a2ui（#182）的做法用代码块：
// 任何 Agent 都写得出，不用改 OpenAlice 的协议。稿里只有句式、槽位与引用，没有数：数由我们按引用取、填进槽位（resolve.ts）。
// 这里只管认格式（形状对不对），不取数；引用名对不上的留给 resolve 逐句说原因。大小只设总长的上限（跟分析工具的定义同一条），
// 句数、条数不设：复盘吧的早报约 80 句（2026-11-12 读），格子滚动装得下。纯函数。

export const BRIEF_FENCE = 'katana-brief'

/** 四个模块：早报（盘前准备）、复盘总结与明日验证（盘后复盘）、个股分析（品种详情里写，#2770，结构见 stock.ts）。 */
export const BRIEF_MODULES = ['morning', 'recap', 'nextDay', 'stock'] as const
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

const COMPARE = ['>=', '<=', '>', '<', '==', '!='] as const
export type Compare = (typeof COMPARE)[number]

const checkSchema = z
  .object({
    text: z.string().min(1),
    slots: z.record(z.string().regex(NAME), z.union([columnSlot, countSlot, thresholdSlot])).default({}),
    subject: z
      .object({
        dataset: z.string().regex(DATASET_ID),
        key: z.string().min(1).optional(),
        column: z.string().min(1).optional(),
        exists: z.boolean().optional(),
      })
      .strict(),
    op: z.enum(COMPARE).optional(),
    value: z
      .union([z.number().finite(), z.object({ cite: z.string().regex(NAME), column: z.string().min(1) }).strict()])
      .optional(),
    basis: z.array(z.string().regex(NAME)).default([]),
  })
  .strict()

const docSchema = z
  .object({
    module: z.enum(BRIEF_MODULES),
    tradeDate: z.string().regex(DATE),
    /** 个股分析稿说的是哪只票（600519.XSHG 这种写法）。 */
    symbol: z
      .string()
      .regex(/^\d{6}\.(XSHG|XSHE|BJSE)$/)
      .optional(),
    /** 请求里人写的「特别关注的方向」，Agent 照抄回来（平台记着的优先，book.ts）。 */
    focus: z.string().optional(),
    sections: z
      .array(
        z
          .object({
            title: z.string().min(1),
            part: z.enum(STOCK_PARTS).optional(),
            sentences: z.array(sentenceSchema),
          })
          .strict(),
      )

      .default([]),
    checks: z.array(checkSchema).default([]),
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

export type DocCheck = { ok: true; doc: BriefDoc } | { ok: false; problems: Problem[] }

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
  const structure = stockDocProblems(doc)
  if (structure.length > 0) return { ok: false, problems: structure }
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
