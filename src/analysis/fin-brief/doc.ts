// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { z } from 'zod'
import { cnSecurityOf, FIN_BASES, FIN_MEASURES } from '@katanaview/market/cn-fin-analysis'
import { CORE_METRICS } from '@katanaview/market/cn-financials'
import type { Problem } from '../../i18n/problem'
import { MAX_DEFINITION_CHARS } from '../definition'

// AI 财务分析的稿（#3009，TSP C06）：Agent 在对话里交一个 ```katana-brief 代码块，module 写 financials。照早报的路子（brief/doc.ts）：
// 稿里只有句式、槽位与引用，没有数；引用是「科目 × 报告期 × 口径 × 量度」或「核心指标 × 报告期」，数由平台按引用从 cn.financials 取（resolve.ts）。
// 稿分三块由 Agent 写：摘要、关注点、风险；第四块「口径」由平台按取到的数写（不让模型自己说口径）。数据缺口也由平台单列。
// 这里只认形状；引用取不取得到、句子能不能显示，留给 resolve 逐句说原因。纯函数。

export const FIN_MODULE = 'financials'
/** Agent 写的三块（口径与数据缺口由平台写）。 */
export const FIN_BLOCKS = ['summary', 'focus', 'risks'] as const
export type FinBlock = (typeof FIN_BLOCKS)[number]

const DATE = /^\d{4}-\d{2}-\d{2}$/
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/

const fieldRef = z
  .object({
    field: z.string().min(1),
    period: z.string().regex(DATE),
    basis: z.enum(FIN_BASES).optional(),
    measure: z.enum(FIN_MEASURES).optional(),
  })
  .strict()
const metricRef = z.object({ metric: z.enum(CORE_METRICS), period: z.string().regex(DATE) }).strict()

const slotSchema = z
  .object({ fact: z.string().regex(NAME), digits: z.number().int().min(0).max(4).optional() })
  .strict()

const sentenceSchema = z
  .object({
    text: z.string().min(1),
    slots: z.record(z.string().regex(NAME), slotSchema).default({}),
    /** 句子另引的数（不填进句子，只当来源）。 */
    facts: z.array(z.string().regex(NAME)).default([]),
  })
  .strict()

const docSchema = z
  .object({
    module: z.literal(FIN_MODULE),
    /** 品种：600519.XSHG，也认 600519、sh600519、830799.BJ 这些写法（cn-code.ts）。 */
    symbol: z.string().min(1),
    /** Agent 写稿时看到的最新一期（报告期末日）。 */
    latestPeriod: z.string().regex(DATE),
    facts: z.record(z.string().regex(NAME), z.union([fieldRef, metricRef])).default({}),
    summary: z.array(sentenceSchema).default([]),
    focus: z.array(sentenceSchema).default([]),
    risks: z.array(sentenceSchema).default([]),
  })
  .strict()

export type FinSlot = z.infer<typeof slotSchema>
export type FinDocSentence = z.infer<typeof sentenceSchema>
export type FinDoc = z.infer<typeof docSchema>

export type FinDocCheck = { ok: true; doc: FinDoc } | { ok: false; problems: Problem[] }

/** 认一份财务分析稿：JSON、形状、品种认得出、至少有一句。symbol 换成本仓库的品种 id（600519.XSHG）。 */
export function parseFinBrief(source: string): FinDocCheck {
  if (source.length > MAX_DEFINITION_CHARS)
    return { ok: false, problems: [msg`稿太大（超过 ${MAX_DEFINITION_CHARS} 个字符）`] }
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    return { ok: false, problems: [msg`不是合法的 JSON`] }
  }
  const parsed = docSchema.safeParse(value)
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.slice(0, 5).map((issue): Problem => {
        const path = issue.path.join('.') || '(root)'
        return msg`格式不对：${path}`
      }),
    }
  const doc = parsed.data
  const security = cnSecurityOf(doc.symbol)
  if (!security) {
    const symbol = doc.symbol
    return { ok: false, problems: [msg`认不出 ${symbol} 是哪只 A 股`] }
  }
  if (FIN_BLOCKS.every((block) => doc[block].length === 0)) return { ok: false, problems: [msg`稿里没有一句`] }
  return { ok: true, doc: { ...doc, symbol: security.ref } }
}
