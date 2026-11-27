// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { createStore, type Store } from '@tanstack/react-store'
import { log } from '../../logging/log'
import type { Problem } from '../../i18n/problem'
import { parseRangeBrief } from './doc'
import { briefMarkdown } from './markdown'
import {
  rangeCiteRule,
  resolveBrief,
  type BriefLookup,
  type FrozenCite,
  type HiddenSentence,
  type RangeQuery,
  type StoredSection,
} from './resolve'

// 区间总结（#2189 第 6 节）：K 线「区间事件」栏里点「让 Agent 总结」，Agent 交的一份 katana-brief（module 为 range）。
// 跟看板的稿同一条取数、逐句判的路（resolve.ts），多一条规则：只能引栏里这次列表里的某一条新闻（rangeCiteRule）。
// 不同的是它不进稿件库：只在内存里，只显示在那一栏里给人看和复制，不存、不生效（不变量「Agent 输出是带来源的建议」）。
// 一次只等一份：栏里点「让 Agent 总结」就登记它的查询（expect），回复来了按最近一次登记的判；换了区间、过滤，旧的总结就不对应了。

export type RangeSummary = {
  agent: string
  receivedAt: number
  sections: StoredSection[]
  hidden: HiddenSentence[]
  cites: Record<string, FrozenCite>
}

export type RangeState = {
  /** 最近一次登记的查询：回复按它判。 */
  expected: { signature: string; query: RangeQuery } | null
  /** 查询签名 → 总结。 */
  summaries: Record<string, RangeSummary>
}

export type RangeReceived =
  | { ok: true; duplicate: boolean; shown: number; hidden: number }
  | { ok: false; problems: Problem[] }

export type RangeBook = {
  store: Store<RangeState>
  /** 栏里点「让 Agent 总结」时登记：回复要引的查询参数与这次列表里每一条的键。返回签名，栏按它读自己的总结。 */
  expect(params: Readonly<Record<string, unknown>>, keys: readonly string[]): string
  receive(input: { origin: string; agent: string; source: string }): Promise<RangeReceived>
}

/** 查询参数的签名（键排好序）：栏里的查询与 Agent 引用的参数按它比。 */
export const rangeSignature = (params: Readonly<Record<string, unknown>>): string =>
  JSON.stringify(Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** 一份总结的纯文字（复制用）：句子加脚注，跟看板的稿导出同一个格式；没显示的句子只写一共几句。 */
export const rangeMarkdown = (summary: RangeSummary, title: string): string =>
  briefMarkdown({ title, sections: summary.sections, cites: summary.cites, hidden: summary.hidden.length })

export function createRangeBook({ lookup, now = Date.now }: { lookup: BriefLookup; now?: () => number }): RangeBook {
  const store = createStore<RangeState>({ expected: null, summaries: {} })
  const seen = new Set<string>()
  return {
    store,
    expect(params, keys) {
      const signature = rangeSignature(params)
      store.setState((state) => ({ ...state, expected: { signature, query: { params, keys: new Set(keys) } } }))
      return signature
    },
    async receive({ origin, agent, source }) {
      if (seen.has(origin)) return { ok: true, duplicate: true, shown: 0, hidden: 0 }
      const expected = store.state.expected
      if (!expected)
        return {
          ok: false,
          problems: [msg`没有在等区间总结：先在图上选日期范围、点「区间事件」，再点「让 Agent 总结」`],
        }
      const parsed = parseRangeBrief(source)
      if (!parsed.ok) {
        log.warn('agent.briefs', t`Agent ${agent} 交的区间总结认不出`)
        return parsed
      }
      // 同一份回复在等取数时可能又交了一次（对话面板重画）：先占住来源。
      seen.add(origin)
      const resolved = await resolveBrief(parsed.doc, lookup, rangeCiteRule(expected.query))
      store.setState((state) => ({
        ...state,
        summaries: {
          ...state.summaries,
          [expected.signature]: {
            agent,
            receivedAt: now(),
            sections: resolved.sections,
            hidden: resolved.hidden,
            cites: resolved.cites,
          },
        },
      }))
      const shown = resolved.sections.reduce((sum, section) => sum + section.sentences.length, 0)
      const hidden = resolved.hidden.length
      log.info('agent.briefs', t`收到 Agent ${agent} 的区间总结：显示 ${shown} 句，${hidden} 句没显示`)
      return { ok: true, duplicate: false, shown, hidden }
    },
  }
}
