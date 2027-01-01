// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useId, useMemo, useState } from 'react'
import type { BlockDiff } from '../../../analysis/fin-brief/diff'
import { FIN_BLOCKS, type FinBlock } from '../../../analysis/fin-brief/doc'
import { finSegments } from '../../../analysis/fin-brief/display'
import { finFootnotes, footnoteText } from '../../../analysis/fin-brief/footnotes'
import { blockTitle } from '../../../analysis/fin-brief/markdown'
import { basisNotes, gapText, listText, periodOf, riskNote } from '../../../analysis/fin-brief/notes'
import type { FinResolved } from '../../../analysis/fin-brief/resolve'
import { adviceMarker } from '../../../analysis/trade-advice'
import { SegmentsView } from '../../../analysis/views/SegmentsView'
import { datasetName } from '../../../connections/sources/dataset-names'
import { renderProblem } from '../../../i18n/problem'
import { Cite, type Source } from '../../../ui/Cite'
import { DiffMark } from '../../../ui/DiffMark'
import { SourcedLine } from '../../../ui/SourcedLine'

// 一份财务分析稿（#3009）：Agent 写的三块（摘要、关注点、风险）+ 平台写的口径说明与数据缺口。
// 出处写成脚注（#3011 评审第 2 条）：句末小号上标编号，悬停看「表 · 报告期 · 行」与引了哪些数，点了跳到稿末的来源清单并高亮那一条；
// 同一行（同一期同一版）只编一个号、清单里只列一次。数都来自同一张表，来源角标（数据集、来源、取数时点）只在清单标题上写一次。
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
  const footnotes = useMemo(() => finFootnotes(resolved), [resolved])
  const table = datasetName(i18n, 'cn.financials')
  const idBase = useId()
  const [active, setActive] = useState<number | null>(null)
  const noteId = (n: number) => `${idBase}fn${n}`
  const jump = (n: number) => {
    setActive(n)
    document.getElementById(noteId(n))?.scrollIntoView({ block: 'nearest' })
  }
  const source: Source = {
    kind: 'dataset',
    id: 'cn.financials',
    name: table,
    provider: resolved.table.provider,
    official: resolved.table.official,
    asOf: resolved.table.asOf,
    note: t`按 ${resolved.table.date} 之前公告的报告对齐`,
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
                const mark = markOf(block, sentence.id)
                return (
                  <SourcedLine
                    key={sentence.id}
                    mark={mark}
                    muted={diff?.side === 'older' && mark !== undefined}
                    foot={
                      <span className="kc-finai-marks">
                        {footnotes.of(sentence).map((n) => {
                          const note = footnotes.list[n - 1]
                          const text = note
                            ? `${footnoteText(note, resolved.symbol, table)} · ${listText(note.uses)}`
                            : ''
                          return (
                            <Button
                              variant="link"
                              key={n}
                              className="kc-finai-fn"
                              title={text}
                              aria-label={t`来源 ${n}：${text}`}
                              onClick={() => jump(n)}
                            >
                              {n}
                            </Button>
                          )
                        })}
                      </span>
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
      {footnotes.list.length > 0 && (
        <section className="kc-finai-block kc-finai-sources" data-block="sources">
          <h5>
            {t`来源`}
            <Cite sources={[source]} />
          </h5>
          <ol>
            {footnotes.list.map((note) => (
              <li
                key={note.n}
                id={noteId(note.n)}
                value={note.n}
                className={note.n === active ? 'is-active' : undefined}
              >
                <span className="kc-finai-source-row">{footnoteText(note, resolved.symbol, table)}</span>
                <span className="kc-finai-source-uses">{t`引了：${listText(note.uses)}`}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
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
