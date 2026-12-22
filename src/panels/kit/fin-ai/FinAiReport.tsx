// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { BlockDiff } from '../../../analysis/fin-brief/diff'
import { FIN_BLOCKS, type FinBlock } from '../../../analysis/fin-brief/doc'
import {
  factLabel,
  finSegments,
  sentenceLabels,
  sentencePeriods,
  sourceText,
} from '../../../analysis/fin-brief/display'
import { blockTitle } from '../../../analysis/fin-brief/markdown'
import { basisNotes, gapText, listText, periodOf, riskNote } from '../../../analysis/fin-brief/notes'
import type { FinResolved, FinSentence, FrozenFact } from '../../../analysis/fin-brief/resolve'
import { adviceMarker } from '../../../analysis/trade-advice'
import { SegmentsView } from '../../../analysis/views/SegmentsView'
import { datasetName } from '../../../connections/sources/dataset-names'
import { renderProblem } from '../../../i18n/problem'
import { Cite, type Source } from '../../../ui/Cite'
import { DiffMark } from '../../../ui/DiffMark'
import { SourcedLine } from '../../../ui/SourcedLine'

// 一份财务分析稿（#3009）：Agent 写的三块（摘要、关注点、风险）+ 平台写的口径说明与数据缺口。
// 每句后面跟一枚报告期小标（第一处引用的「2026 三季报 · 单季 · 营业总收入 同比」，几处引用写「等 N 处」）和来源角标（cn.financials 那几期、公告日、取数时点）。
// 对比时（diff 给了）关注点与风险前面标「新」「消失」；消失的那几句只在旧的那份里画、划掉。

/** 对比里这一份是哪一边：新的那份标「新」，旧的那份标「消失」。 */
export type DiffSide = { side: 'newer' | 'older'; blocks: Partial<Record<FinBlock, BlockDiff>> }

export function FinAiReport({ resolved, diff }: { resolved: FinResolved; diff?: DiffSide }) {
  const { t, i18n } = useLingui()
  const separator = t({ message: '；', context: '原因之间的分隔符' })
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- i18n.locale 不在函数里读，只用来在切了语言时重算理由
  const marks = useMemo(() => adviceMarker(i18n), [i18n, i18n.locale])
  const risk = riskNote(resolved.risk)
  const notes = basisNotes(resolved)
  // 一句的数都来自同一张表：合成一枚来源角标，卡里逐个写「哪一期、什么口径、哪个科目」与用到的报告期、公告日。
  const sourceOf = (sentence: FinSentence): Source[] => {
    const facts = sentence.facts.flatMap((name) => (resolved.facts[name] ? [resolved.facts[name]] : []))
    if (facts.length === 0) return []
    const notes = facts.map((fact: FrozenFact) => {
      const label = factLabel(fact)
      const periods = fact.sources.map(sourceText).join(separator)
      return t`${label}（${periods}）`
    })
    return [
      {
        kind: 'dataset',
        id: 'cn.financials',
        name: datasetName(i18n, 'cn.financials'),
        provider: resolved.table.provider,
        official: resolved.table.official,
        asOf: resolved.table.asOf,
        note: notes.join(separator),
      },
    ]
  }
  const markOf = (block: FinBlock, id: string) => {
    const blockDiff = diff?.blocks[block]
    if (!blockDiff) return undefined
    if (diff.side === 'newer' && blockDiff.added.has(id)) return <DiffMark kind="added" />
    if (diff.side === 'older' && blockDiff.removed.has(id)) return <DiffMark kind="removed" />
    return undefined
  }
  return (
    <div className="kc-finai-report">
      {FIN_BLOCKS.map((block) => {
        const sentences = resolved.blocks[block]
        const extra = block === 'risks' && risk
        if (sentences.length === 0 && !extra) return null
        return (
          <section key={block} className="kc-finai-block" data-block={block}>
            <h5>{blockTitle(block)}</h5>
            <ul>
              {extra && (
                <SourcedLine foot={<span className="kc-finai-by">{t`平台按简称判`}</span>}>
                  <span className="kc-finai-risk">{risk}</span>
                </SourcedLine>
              )}
              {sentences.map((sentence) => {
                const periods = sentencePeriods(sentence, resolved.facts)
                const labels = sentenceLabels(sentence, resolved.facts)
                const mark = markOf(block, sentence.id)
                return (
                  <SourcedLine
                    key={sentence.id}
                    mark={mark}
                    muted={diff?.side === 'older' && mark !== undefined}
                    foot={
                      <>
                        {periods[0] && (
                          <span className="kc-finai-period" title={labels.join('\n')}>
                            {periods.length > 1 ? t`${periods[0]} 等 ${periods.length} 种` : periods[0]}
                          </span>
                        )}
                        <Cite sources={sourceOf(sentence)} />
                      </>
                    }
                  >
                    <span data-sentence={sentence.id}>
                      <SegmentsView segments={finSegments(sentence, resolved.facts)} marks={marks} />
                    </span>
                  </SourcedLine>
                )
              })}
            </ul>
          </section>
        )
      })}
      {/* 口径说明默认合着：第一条（对齐到哪天）写在标题行上，点开看全部。对比时两边各一份太占地方，只在全文里给。 */}
      {!diff && (
        <details className="kc-finai-block is-platform kc-finai-basis" data-block="basis">
          <summary>
            <h5>
              {blockTitle('basis')}
              <span className="kc-finai-by">{t`平台写`}</span>
            </h5>
            <span className="kc-finai-basis-head">{t`按公告日对齐，截至 ${resolved.table.date} · 共 ${notes.length} 条`}</span>
          </summary>
          <ul>
            {notes.map((note) => (
              <SourcedLine key={note}>{note}</SourcedLine>
            ))}
          </ul>
        </details>
      )}
      <section className="kc-finai-block is-platform is-gaps" data-block="gaps">
        <h5>
          {blockTitle('gaps')}
          <span className="kc-finai-by">{t`平台写，不编`}</span>
        </h5>
        <ul>
          {resolved.coverage.missing.length === 0 && resolved.gaps.length === 0 && (
            <SourcedLine>{t`没有：最近的报告期都在，引到的数都取到了`}</SourcedLine>
          )}
          {resolved.coverage.missing.length > 0 && (
            <SourcedLine>{t`报告期缺：${listText(resolved.coverage.missing.map(periodOf))}`}</SourcedLine>
          )}
          {resolved.gaps.map((gap) => (
            <SourcedLine key={`${gap.block}${gap.text}`}>
              <span className="kc-finai-gap-text">{t`${blockTitle(gap.block)}里有一句没显示：引的数取不到`}</span>
              <span className="kc-finai-gap-why">{gapText(gap, resolved).join(separator)}</span>
            </SourcedLine>
          ))}
        </ul>
      </section>
      {resolved.hidden.length > 0 && !diff && (
        <details className="kc-finai-hidden">
          <summary>{t`另有 ${resolved.hidden.length} 句格式不对，没显示`}</summary>
          <ul>
            {resolved.hidden.map((item) => (
              <li key={`${item.block}${item.text}`}>
                {item.text}
                {' — '}
                {item.reasons.map((reason) => renderProblem(reason, i18n)).join(separator)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
