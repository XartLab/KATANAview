// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { FinFactSource } from '@katanaview/market/cn-fin-analysis'
import { periodName } from '../financials-model'
import { FIN_BLOCKS } from './doc'
import { basisName, factShortName } from './display'
import type { FinResolved, FinSentence } from './resolve'

// 财务分析稿的脚注（#3011 评审第 2 条）：来源是 cn.financials 里这只票的「某一期的那一行」（报告期 + 这一版的公告日）。
// 一份稿里同一行只编一个号（按第一次被引的先后），句末写小号上标编号；稿末列一次来源清单，每条写「表 · 报告期 · 行」与这一行被引了哪些数。
// 界面与复制成 Markdown 用同一份编号。纯函数。

export type FinFootnote = {
  n: number
  source: FinFactSource
  /** 这一行被引了哪些数（「营业总收入 同比（单季）」），去重、按先后。 */
  uses: string[]
}

export type FinFootnotes = {
  list: FinFootnote[]
  /** 一句的脚注编号（去重、升序）。 */
  of: (sentence: Pick<FinSentence, 'facts'>) => number[]
}

const rowKey = (source: FinFactSource) => `${source.periodEnd}|${source.announceDate}|${source.revised}`

export function finFootnotes(resolved: Pick<FinResolved, 'blocks' | 'facts'>): FinFootnotes {
  const byKey = new Map<string, FinFootnote>()
  const visit = (sentence: Pick<FinSentence, 'facts'>): number[] => {
    const numbers = new Set<number>()
    for (const name of sentence.facts) {
      const fact = resolved.facts[name]
      if (!fact) continue
      const use = t`${factShortName(fact)}（${basisName(fact.basis)}）`
      for (const source of fact.sources) {
        const key = rowKey(source)
        let note = byKey.get(key)
        if (!note) {
          note = { n: byKey.size + 1, source, uses: [] }
          byKey.set(key, note)
        }
        if (!note.uses.includes(use)) note.uses.push(use)
        numbers.add(note.n)
      }
    }
    return [...numbers].sort((a, b) => a - b)
  }
  for (const block of FIN_BLOCKS) for (const sentence of resolved.blocks[block]) visit(sentence)
  return { list: [...byKey.values()], of: visit }
}

/** 脚注的「表 · 报告期 · 行」：财务报表 · 2026 三季报 · 605990.XSHG 2026-09-30 那一行（2026-10-27 公告，更正版）。 */
export function footnoteText(note: FinFootnote, symbol: string, table: string): string {
  const period = periodName(note.source)
  const row = note.source.revised
    ? t`${symbol} ${note.source.periodEnd} 那一行（${note.source.announceDate} 公告，更正版）`
    : t`${symbol} ${note.source.periodEnd} 那一行（${note.source.announceDate} 公告）`
  return `${table} · ${period} · ${row}`
}
