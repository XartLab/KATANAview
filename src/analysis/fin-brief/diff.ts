// SPDX-License-Identifier: AGPL-3.0-only
import type { FinBlock } from './doc'
import type { FinResolved, FinSentence, FrozenFact } from './resolve'

// 同一只票新旧两份稿的对比（#3009，比 TSP 多的一项）：关注点、风险里哪些是新出现的、哪些消失了。纯函数。
// 怎么算「同一个关注点」：看它引了哪些数，去掉报告期（新稿引的是新一期，旧稿引的是旧一期，说的是同一件事）：
// 科目 + 口径 + 量度，或核心指标。两句引的这一组一样就算同一个关注点（措辞变了不算新的）；对不上的才是新出现 / 消失的。

/** 一处引用去掉报告期后的样子。 */
export function factSignature(fact: FrozenFact): string {
  if ('metric' in fact.ref) return `metric:${fact.ref.metric}`
  return `field:${fact.ref.field}:${fact.basis}:${fact.ref.measure ?? 'value'}`
}

/** 一句的签名：引的各个数的签名，排好序。 */
export const sentenceSignature = (sentence: FinSentence, facts: Readonly<Record<string, FrozenFact>>): string =>
  [...new Set(sentence.facts.flatMap((name) => (facts[name] ? [factSignature(facts[name])] : [])))].sort().join('|')

export type BlockDiff = {
  /** 新稿里新出现的句子 id。 */
  added: ReadonlySet<string>
  /** 旧稿里有、新稿里没了的句子 id。 */
  removed: ReadonlySet<string>
}

/** 一块（关注点或风险）的新旧对比。 */
export function blockDiff(
  older: Pick<FinResolved, 'blocks' | 'facts'>,
  newer: Pick<FinResolved, 'blocks' | 'facts'>,
  block: FinBlock,
): BlockDiff {
  const oldSigs = new Map(older.blocks[block].map((item) => [item.id, sentenceSignature(item, older.facts)]))
  const newSigs = new Map(newer.blocks[block].map((item) => [item.id, sentenceSignature(item, newer.facts)]))
  const oldSet = new Set(oldSigs.values())
  const newSet = new Set(newSigs.values())
  return {
    added: new Set([...newSigs].filter(([, sig]) => !oldSet.has(sig)).map(([id]) => id)),
    removed: new Set([...oldSigs].filter(([, sig]) => !newSet.has(sig)).map(([id]) => id)),
  }
}
